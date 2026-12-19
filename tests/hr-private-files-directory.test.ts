import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { directory } from '../src/server/hr/private-files';

test('private file override only applies to the test environment', () => {
  const nodeEnv = process.env.NODE_ENV;
  const old = process.env.HR_TEST_PRIVATE_FILES_DIR;
  try {
    process.env.HR_TEST_PRIVATE_FILES_DIR = resolve(
      'work/synthetic-private-files'
    );
    process.env.NODE_ENV = 'test';
    assert.equal(directory(), resolve('work/synthetic-private-files'));
    process.env.NODE_ENV = 'production';
    assert.equal(directory(), resolve(process.cwd(), 'data', 'hr-files'));
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
    if (old === undefined) delete process.env.HR_TEST_PRIVATE_FILES_DIR;
    else process.env.HR_TEST_PRIVATE_FILES_DIR = old;
  }
});
