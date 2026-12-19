import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  callFaceService,
  faceConfiguration,
} from '../src/modules/hr/face/provider';

const settings = {
  FACE_SERVICE_URL: 'http://127.0.0.1:12345',
  FACE_SERVICE_TOKEN: 'synthetic-face-transport-token-123456789',
  CONFIG_ENCRYPTION_KEY: 'synthetic-face-transport-encryption-123456789',
};
async function withProvider(
  response: (init?: RequestInit) => Response | Promise<Response>,
  check: () => Promise<void>
) {
  const originalFetch = globalThis.fetch;
  const old = Object.fromEntries(
    Object.keys(settings).map((k) => [k, process.env[k]])
  );
  Object.assign(process.env, settings);
  globalThis.fetch = async (_input, init) => response(init);
  try {
    await check();
  } finally {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}
function responseFromChunks(
  chunks: Uint8Array[],
  onCancel: () => void,
  headers: Record<string, string> = {}
) {
  let index = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index === chunks.length) controller.close();
        else controller.enqueue(chunks[index++]);
      },
      cancel() {
        onCancel();
      },
    }),
    { headers }
  );
}
test('accepts a bounded streamed JSON response with split UTF-8 characters', async () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ ready: true, name: '测试' })
  );
  await withProvider(
    () =>
      responseFromChunks(
        [bytes.slice(0, 24), bytes.slice(24, 25), bytes.slice(25)],
        () => {}
      ),
    async () => {
      assert.deepEqual(await callFaceService('/health'), {
        ready: true,
        name: '测试',
      });
    }
  );
});
test('rejects a declared oversized response and cancels its body', async () => {
  let cancelled = false;
  await withProvider(
    () =>
      responseFromChunks(
        [new Uint8Array(1)],
        () => {
          cancelled = true;
        },
        { 'content-length': '250001' }
      ),
    async () => {
      await assert.rejects(
        callFaceService('/health'),
        (e: any) => e.status === 502 && !e.message.includes('sensitive')
      );
      assert.equal(cancelled, true);
    }
  );
});
test('refuses redirects and cancels their bodies', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let redirect: RequestRedirect | undefined;
    let cancelled = false;
    await withProvider(
      (init) => {
        redirect = init?.redirect;
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{}'));
              controller.close();
            },
            cancel() {
              cancelled = true;
            },
          }),
          { status, headers: { location: 'https://other.example/v1/verify' } }
        );
      },
      async () => {
        await assert.rejects(
          callFaceService('/v1/verify', { imageBase64: 'synthetic' }),
          { message: 'Face service returned an invalid response.', status: 502 }
        );
        assert.equal(redirect, 'manual');
        assert.equal(cancelled, true);
      }
    );
  }
});
test('stops chunked responses at the byte limit even without content length', async () => {
  let cancelled = false,
    pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++;
      controller.enqueue(new Uint8Array(32768));
    },
    cancel() {
      cancelled = true;
    },
  });
  await withProvider(
    () => new Response(stream),
    async () => {
      await assert.rejects(
        callFaceService('/health'),
        (e: any) => e.status === 502
      );
      assert.equal(cancelled, true);
      assert.ok(pulls < 20);
    }
  );
});
test('enforces bytes instead of character count and rejects malformed UTF-8 safely', async () => {
  const unicode = new TextEncoder().encode(
    JSON.stringify({ text: '界'.repeat(100_000) })
  );
  for (const bytes of [unicode, new Uint8Array([0xff, 0xfe])]) {
    await withProvider(
      () => new Response(bytes),
      async () => {
        await assert.rejects(
          callFaceService('/health'),
          (e: any) => e.status === 502
        );
      }
    );
  }
});
test('interrupted streams fail closed without exposing provider diagnostics', async () => {
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error('private-provider-diagnostic'));
    },
  });
  await withProvider(
    () => new Response(stream),
    async () => {
      await assert.rejects(
        callFaceService('/health'),
        (e: any) =>
          e.status === 503 && !e.message.includes('private-provider-diagnostic')
      );
    }
  );
});

test('busy or unavailable recognition does not tell employees to retake a photo', async () => {
  for (const code of ['BUSY', 'MODELS_UNAVAILABLE', 'INFERENCE_FAILED']) {
    await withProvider(
      () =>
        Response.json(
          { error: { code, message: 'private diagnostics' } },
          { status: 503 }
        ),
      async () => {
        await assert.rejects(
          callFaceService('/v1/verify', { imageBase64: 'synthetic' }),
          (e: any) =>
            e.status === 503 &&
            e.message ===
              'Face verification is temporarily unavailable. Please try again.'
        );
      }
    );
  }
});

test('face transport rejects non-loopback plaintext before sending credentials or images', async () => {
  let requests = 0;
  await withProvider(
    () => {
      requests++;
      return Response.json({ ready: true });
    },
    async () => {
      for (const url of [
        'http://face-service:8092',
        'http://192.168.1.5:8092',
        'http://127.0.0.1.attacker.example',
        'http://localhost:8092',
        'https://user:secret@face.internal.example',
        'https://face.internal.example?token=secret',
        'file:///tmp/test',
        'not-a-url',
      ]) {
        process.env.FACE_SERVICE_URL = url;
        assert.equal(faceConfiguration().configured, false);
        await assert.rejects(
          () => callFaceService('/verify', { image: 'synthetic' }),
          (e: any) => e.status === 503
        );
      }
      assert.equal(requests, 0);
      for (const url of [
        'http://127.0.0.1:8092',
        'http://[::1]:8092',
        'https://face.internal.example',
      ]) {
        process.env.FACE_SERVICE_URL = url;
        assert.equal(faceConfiguration().configured, true);
        await callFaceService('/health');
      }
      assert.equal(requests, 3);
    }
  );
});

test('face transport only permits fixed service endpoints on its configured origin', async () => {
  let requests = 0;
  await withProvider(
    () => {
      requests++;
      return Response.json({ ready: true });
    },
    async () => {
      for (const path of [
        'https://outside.example/v1/verify',
        '//outside.example/v1/verify',
        '/v1/verify?forward=outside',
        '/v1/../health',
        'health',
      ]) {
        await assert.rejects(
          () => callFaceService(path, { image: 'synthetic' }),
          (e: any) => e.status === 503
        );
      }
      assert.equal(requests, 0);
      for (const path of ['/health', '/v1/templates', '/v1/verify'])
        await callFaceService(path);
      assert.equal(requests, 3);
    }
  );
});
