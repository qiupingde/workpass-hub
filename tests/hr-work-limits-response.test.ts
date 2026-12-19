import assert from 'node:assert/strict';
import test from 'node:test';

import { ApiError, apiPost } from '../src/lib/api-client';

test('malformed work-limit response bodies never prove rejection at 409, 200 or 503', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const status of [409, 200, 503]) {
      for (const body of [
        '{"code":-1,"message":',
        'null',
        '{"code":-1}',
        '<html>proxy error</html>',
      ]) {
        globalThis.fetch = async () => new Response(body, { status });
        await assert.rejects(
          apiPost('/api/hr/work-limits', {
            companyId: 'response-test-company',
            action: 'evaluation.create',
            data: { idempotencyKey: 'must-preserve-original-key' },
          }),
          (error: unknown) => {
            assert.ok(error instanceof ApiError);
            assert.equal(error.httpStatus, status);
            assert.equal(error.responseValidated, false);
            return true;
          }
        );
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('only a complete application error envelope proves a business rejection; valid success remains unchanged', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      Response.json(
        {
          code: -1,
          message: 'Source changed',
          reasonCode: 'work_limit_source_changed',
        },
        { status: 409 }
      );
    await assert.rejects(
      apiPost('/api/hr/work-limits', {}),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.httpStatus, 409);
        assert.equal(error.responseValidated, true);
        assert.equal(error.reasonCode, 'work_limit_source_changed');
        return true;
      }
    );
    globalThis.fetch = async () =>
      Response.json({
        code: 0,
        message: 'ok',
        data: { id: 'evaluation', version: 1 },
      });
    assert.deepEqual(await apiPost('/api/hr/work-limits', {}), {
      id: 'evaluation',
      version: 1,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
