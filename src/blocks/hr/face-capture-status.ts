export function faceCaptureStatus(value: {
  recognitionReady: boolean;
  livenessAvailable: boolean;
  requireLiveness?: boolean;
}) {
  if (!value.recognitionReady) return 'unavailable';
  if (value.requireLiveness == null) return 'unknown';
  if (value.requireLiveness && !value.livenessAvailable)
    return 'requiredUnavailable';
  if (!value.requireLiveness) return 'optional';
  return 'ready';
}

/** A missing/older capability response is unknown, not proof of a disabled check. */
export function faceServiceSummary(value?: {
  recognitionReady: boolean;
  livenessAvailable: boolean;
  requireLiveness?: boolean;
}) {
  if (!value) return { ready: false, detail: 'captureLivenessUnknown' };
  const status = faceCaptureStatus(value);
  if (status === 'unknown')
    return { ready: false, detail: 'captureLivenessUnknown' };
  if (status === 'requiredUnavailable')
    return { ready: false, detail: 'captureLivenessRequired' };
  if (status === 'optional')
    return { ready: true, detail: 'captureLivenessOptional' };
  if (status === 'ready') return { ready: true, detail: 'livenessOn' };
  return { ready: false, detail: null };
}
