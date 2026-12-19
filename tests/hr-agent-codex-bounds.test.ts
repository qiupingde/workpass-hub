import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'qa-codex-bounds-'));
const executable = join(dir, 'fake-codex.cjs');
Object.assign(process.env, {
  HR_AGENT_PROVIDER: 'codex',
  HR_CODEX_COMMAND: process.execPath,
  HR_CODEX_COMMAND_ARGS: JSON.stringify([executable]),
  NODE_ENV: 'test',
});
const { callCodexLuna } = await import('../src/server/hr/agent-codex');
after(() => cleanupHrTest(dir));
async function fake(body: string) {
  await writeFile(
    executable,
    `#!${process.execPath}\nprocess.stdin.resume(); process.stdin.on('end', () => { ${body} });\n`,
    { mode: 0o700 }
  );
}
const config = { apiKey: 'unused', model: 'unused' };
test('CLI command arguments require a bounded JSON string array', async () => {
  const saved = process.env.HR_CODEX_COMMAND_ARGS;
  try {
    for (const value of [
      'not-json',
      '{}',
      '[1]',
      '[""]',
      JSON.stringify(['x'.repeat(4097)]),
      JSON.stringify(['bad\0arg']),
      JSON.stringify(Array(17).fill('x')),
    ]) {
      process.env.HR_CODEX_COMMAND_ARGS = value;
      await assert.rejects(callCodexLuna(config, [], []), /notConfigured/);
    }
  } finally {
    process.env.HR_CODEX_COMMAND_ARGS = saved;
  }
});
test('CLI output beyond 512 KiB is rejected before a reply can be accepted', async () => {
  await fake(
    "process.stdout.write('x'.repeat(512 * 1024 + 1)); setTimeout(() => process.exit(0), 1000);"
  );
  await assert.rejects(callCodexLuna(config, [], []), /modelUnavailable/);
});
for (const type of ['file_change', 'mcp_tool_call', 'web_search']) {
  test(`CLI native ${type} event is rejected`, async () => {
    await fake(
      `process.stdout.write(JSON.stringify({item:{type:${JSON.stringify(type)}}})+'\\n');setTimeout(() => process.exit(0),1000);`
    );
    await assert.rejects(callCodexLuna(config, [], []), /notAllowed/);
  });
}
test('CLI in-flight cancellation releases the active slot so a subsequent request can run', async () => {
  await fake('setTimeout(() => process.exit(0), 10000);');
  const controller = new AbortController();
  const pending = callCodexLuna(config, [], [], { signal: controller.signal });
  const timer = setTimeout(() => controller.abort(), 250);
  try {
    await assert.rejects(pending, /modelTimeout/);
  } finally {
    clearTimeout(timer);
  }
  await fake(
    "const fs=require('node:fs');const args=process.argv;fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify({role:'assistant',content:'QA slot released',tool_calls:[]}));"
  );
  assert.equal(
    (await callCodexLuna(config, [], [])).content,
    'QA slot released'
  );
});
