import { z } from 'zod';

import { HrError } from '../core';

export const faceTemplate = z.object({
  modelVersion: z.string().min(1).max(200),
  encoding: z.literal('float32-le-base64'),
  dimensions: z.literal(128),
  data: z.string().min(1).max(2048),
});
export const livenessResult = z
  .object({
    status: z.enum(['passed', 'failed', 'unavailable', 'not_requested']),
    score: z.number().finite().min(0).max(1).nullable().optional(),
    threshold: z.number().finite().min(0.5).max(1).nullable().optional(),
    modelVersion: z.string().nullable().optional(),
  })
  .refine(
    (value) =>
      value.status !== 'passed' ||
      (value.score != null &&
        value.threshold != null &&
        value.score >= value.threshold),
    'Passed liveness must include a valid score meeting its threshold.'
  );
const quality = z.object({ faceCount: z.literal(1) }).passthrough();
const captureFingerprint = z.object({
  version: z.literal('decoded-bgr-hmac-v1'),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export const extractionResult = z.object({
  template: faceTemplate,
  quality,
  liveness: livenessResult,
  accepted: z.boolean(),
  reviewImageBase64: z.string().max(90_000),
  captureFingerprint,
});
export const verificationResult = z.object({
  matched: z.boolean(),
  score: z.number().finite().min(-1).max(1),
  threshold: z.number().finite().gt(0).lt(1),
  accepted: z.boolean(),
  quality,
  liveness: livenessResult,
  modelVersion: z.string().min(1).max(200),
  captureFingerprint,
});

/** Biometric photos and provider credentials require TLS outside literal loopback. */
function faceServiceEndpoint(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol === 'https:') return url;
    if (
      url.protocol === 'http:' &&
      ['127.0.0.1', '[::1]'].includes(url.hostname)
    )
      return url;
    return null;
  } catch {
    return null;
  }
}

/** Server-side temporary compatibility state; only admins see the status. */
export function legacyFaceClockInAllowed() {
  return process.env.FACE_ALLOW_LEGACY_CLOCK_IN === 'true';
}

export function faceConfiguration() {
  const serviceUrl = process.env.FACE_SERVICE_URL || '';
  const token = process.env.FACE_SERVICE_TOKEN || '';
  const encryption = process.env.CONFIG_ENCRYPTION_KEY || '';
  return {
    serviceUrl,
    token,
    configured:
      !!faceServiceEndpoint(serviceUrl) &&
      token.length >= 32 &&
      encryption.length >= 32,
    requireLiveness: process.env.FACE_REQUIRE_LIVENESS !== 'false',
  };
}

const maxFaceResponseBytes = 250_000;

/** Bound provider data before buffering; provider responses may contain biometric templates. */
async function readFaceResponse(response: Response): Promise<string> {
  const invalid = () =>
    new HrError('Face service returned an invalid response.', 502);
  const length = response.headers.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > maxFaceResponseBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw invalid();
  }
  if (!response.body) throw invalid();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxFaceResponseBytes) throw invalid();
      chunks.push(part.value);
    }
  } catch (error) {
    if (error instanceof HrError) throw error;
    throw new HrError(
      'Face verification is temporarily unavailable. Please try again.',
      503
    );
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const data = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw invalid();
  }
}

export async function callFaceService(path: string, body?: unknown) {
  const config = faceConfiguration();
  if (!config.configured)
    throw new HrError('Face verification is not configured.', 503);
  const base = faceServiceEndpoint(config.serviceUrl);
  if (!base) throw new HrError('Face verification is not configured.', 503);
  // Only these fixed endpoints are needed. A protocol-relative or absolute
  // path must never redirect a biometric payload and token to another host.
  if (!['/health', '/v1/templates', '/v1/verify'].includes(path))
    throw new HrError('Face verification is not configured.', 503);
  const target = new URL(path, base.origin);
  let response: Response;
  try {
    response = await fetch(target, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(body ? 20_000 : 4_000),
      redirect: 'manual',
    });
  } catch {
    throw new HrError(
      'Face verification is temporarily unavailable. Please try again.',
      503
    );
  }
  if (response.status >= 300 && response.status < 400) {
    void response.body?.cancel().catch(() => undefined);
    throw new HrError('Face service returned an invalid response.', 502);
  }
  const text = await readFaceResponse(response);
  let result: any;
  try {
    result = JSON.parse(text);
  } catch {
    throw new HrError('Face service returned an invalid response.', 502);
  }
  if (!response.ok) {
    // Return an allow-listed error category, never arbitrary provider diagnostics.
    const code = String(result?.error?.code || '').toLowerCase();
    const messages: Record<string, string> = {
      face_cropped: 'Your face is too close or cut off. Hold the phone further away and retake the photo.',
      face_not_found: 'No face was detected. Retake a clear photo.',
      no_face: 'No face was detected. Retake a clear photo.',
      multiple_faces: 'Only one person may appear in the photo.',
      invalid_image: 'The photo could not be read. Please retake it.',
      face_too_small: 'Move closer to the camera and retake the photo.',
      liveness_unavailable: 'Liveness verification is unavailable. Contact HR.',
      model_version_mismatch:
        'Your face profile needs to be registered again. Contact HR.',
      busy: 'Face verification is temporarily unavailable. Please try again.',
      models_unavailable:
        'Face verification is temporarily unavailable. Please try again.',
      inference_failed:
        'Face verification is temporarily unavailable. Please try again.',
    };
    throw new HrError(
      messages[code] ||
        'Face verification could not be completed. Please retake the photo or contact HR.',
      response.status >= 500 ? 503 : 422
    );
  }
  return result;
}

export async function faceCapabilities() {
  const config = faceConfiguration();
  const value = {
    configured: config.configured,
    recognitionReady: false,
    livenessAvailable: false,
    requireLiveness: config.requireLiveness,
  };
  if (!config.configured) return value;
  try {
    const health = await callFaceService('/health');
    return {
      ...value,
      recognitionReady:
        health.ready === true &&
        health.captureFingerprintVersion === 'decoded-bgr-hmac-v1',
      livenessAvailable: health.livenessAvailable === true,
    };
  } catch {
    return value;
  }
}
