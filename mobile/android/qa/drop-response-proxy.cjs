// Isolated local QA only. Forward headers/body unchanged, log hashes, never credentials or full bodies.
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const options = Object.fromEntries(
  process.argv.slice(2).map((x) => {
    const index = x.indexOf('=');
    return [x.slice(0, index), x.slice(index + 1)];
  })
);
if (
  options.port !== '3112' ||
  options.target !== '3108' ||
  !options.company ||
  !options.log
)
  throw Error('Explicit local-only fixture options required');
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
let dropped = false;
const server = http.createServer((request, response) => {
  const chunks = [];
  let size = 0;
  request.on('data', (chunk) => {
    size += chunk.length;
    if (size > 262144) {
      request.destroy();
      return;
    }
    chunks.push(chunk);
  });
  request.on('end', () => {
    const body = Buffer.concat(chunks);
    let command;
    try {
      command = JSON.parse(body.toString());
    } catch {}
    const upstream = http.request(
      {
        hostname: '127.0.0.1',
        port: 3108,
        path: request.url,
        method: request.method,
        headers: request.headers,
      },
      (incoming) => {
        const output = [];
        let length = 0;
        incoming.on('data', (chunk) => {
          length += chunk.length;
          if (length > 4194304) {
            incoming.destroy();
            return;
          }
          output.push(chunk);
        });
        incoming.on('end', () => {
          const content = Buffer.concat(output);
          let envelope;
          try {
            const encoding = incoming.headers['content-encoding'];
            const decoded =
              encoding === 'gzip'
                ? zlib.gunzipSync(content)
                : encoding === 'deflate'
                  ? zlib.inflateSync(content)
                  : content;
            envelope = JSON.parse(decoded.toString());
          } catch {}
          const result = envelope?.data;
          if (
            !dropped &&
            command?.companyId === options.company &&
            command?.action === 'unit.save' &&
            incoming.statusCode === 200 &&
            envelope?.code === 0 &&
            result?.outcome === 'committed'
          ) {
            dropped = true;
            const targets = result.items
              .map((x) => ({
                itemId: x.itemId,
                timesheetId: x.timesheetId,
                version: x.version,
              }))
              .sort((a, b) => a.itemId.localeCompare(b.itemId));
            fs.appendFileSync(
              options.log,
              JSON.stringify({
                event: 'response_truncated_after_upstream_commit',
                at: new Date().toISOString(),
                action: command.action,
                batchId: result.id,
                unitId: result.unitId,
                requestKeyHash: hash(command.data.idempotencyKey),
                forwardedBodyHash: hash(body),
                targetIdsHash: hash(JSON.stringify(targets)),
                targetCount: targets.length,
                upstreamOutcome: result.outcome,
                upstreamStatus: incoming.statusCode,
              }) + '\n'
            );
            // Deliver headers then a truncated declared body: OkHttp must not silently treat HTTP 200 as success.
            const headers = {
              ...incoming.headers,
              'content-length': Math.max(content.length, 2),
              connection: 'close',
            };
            delete headers['transfer-encoding'];
            response.writeHead(incoming.statusCode, headers);
            response.write(content.subarray(0, 1));
            response.end();
            return;
          }
          response.writeHead(incoming.statusCode, incoming.headers);
          response.end(content);
        });
        incoming.on('error', () => response.destroy());
      }
    );
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });
    upstream.end(body);
  });
});
server.listen(3112, '127.0.0.1', () =>
  fs.appendFileSync(
    options.log,
    JSON.stringify({
      event: 'proxy_ready',
      listen: '127.0.0.1:3112',
      upstream: '127.0.0.1:3108',
    }) + '\n'
  )
);
process.on('SIGTERM', () => server.close(() => process.exit(0)));
