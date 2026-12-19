// Local synthetic C3D QA only. The upstream is fixed; no request headers or payloads are logged.
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const options = Object.fromEntries(
  process.argv.slice(2).map((item) => {
    const i = item.indexOf('=');
    return [item.slice(0, i), item.slice(i + 1)];
  })
);
const port = Number(options.port);
const upstreamPort = Number(options.upstream ?? 3108);
const routes = {
  submit: '/api/hr/mobile/leave',
  'accrual.apply': '/api/hr/leave-entitlements',
  'revocation.request': '/api/hr/leave-entitlements',
  'revocation.review': '/api/hr/leave-entitlements',
  'revocation.cancel': '/api/hr/leave-entitlements',
};
if (
  !Number.isInteger(port) ||
  port < 3113 ||
  port > 3199 ||
  ![3108, 3128, 3138].includes(upstreamPort) ||
  port === upstreamPort ||
  !options.company ||
  !routes[options.action] ||
  !options.log
)
  throw Error('Explicit isolated C3D QA options required');
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const record = (data) =>
  fs.appendFileSync(
    options.log,
    JSON.stringify({ ...data, at: new Date().toISOString() }) + '\n'
  );
let dropped = false;
const sockets = new Set();
const server = http.createServer((request, response) => {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  request.on('data', (chunk) => {
    size += chunk.length;
    if (size > 262144) {
      tooLarge = true;
      request.destroy();
      return;
    }
    chunks.push(chunk);
  });
  request.on('error', () => response.destroy());
  request.on('end', () => {
    if (tooLarge) return;
    const body = Buffer.concat(chunks);
    let command;
    try {
      command = JSON.parse(body.toString());
    } catch {}
    const upstream = http.request(
      {
        hostname: '127.0.0.1',
        port: upstreamPort,
        path: request.url,
        method: request.method,
        headers: request.headers,
      },
      (incoming) => {
        const chunks = [];
        let size = 0;
        let tooLarge = false;
        incoming.on('data', (chunk) => {
          size += chunk.length;
          if (size > 4194304) {
            tooLarge = true;
            incoming.destroy();
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        incoming.on('error', () => response.destroy());
        incoming.on('end', () => {
          if (tooLarge) return;
          const content = Buffer.concat(chunks);
          let envelope;
          try {
            const encoding = incoming.headers['content-encoding'];
            const decoded =
              encoding === 'gzip'
                ? zlib.gunzipSync(content, { maxOutputLength: 4194304 })
                : encoding === 'deflate'
                  ? zlib.inflateSync(content, { maxOutputLength: 4194304 })
                  : encoding === 'br'
                    ? zlib.brotliDecompressSync(content, {
                        maxOutputLength: 4194304,
                      })
                    : content;
            envelope = JSON.parse(decoded.toString());
          } catch {}
          const result = envelope?.data;
          if (
            !dropped &&
            request.method === 'POST' &&
            request.url?.split('?')[0] === routes[options.action] &&
            command?.companyId === options.company &&
            command?.action === options.action &&
            typeof command?.data?.idempotencyKey === 'string' &&
            incoming.statusCode === 200 &&
            envelope?.code === 0 &&
            result?.id &&
            result?.outcome !== 'blocked'
          ) {
            dropped = true;
            record({
              event: 'response_truncated_after_upstream_commit',
              action: command.action,
              requestKeyHash: hash(command.data.idempotencyKey),
              forwardedBodyHash: hash(body),
              confirmedResultHash: hash(JSON.stringify(result)),
              targetIdHash: hash(result.id),
              upstreamStatus: incoming.statusCode,
            });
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
      }
    );
    upstream.on('error', () => response.destroy());
    upstream.setTimeout(90000, () => upstream.destroy());
    upstream.end(body);
  });
});
server.on('connection', (socket) => {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
});
server.listen(port, '127.0.0.1', () =>
  record({
    event: 'proxy_ready',
    port,
    destination: `127.0.0.1:${upstreamPort}`,
  })
);
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    for (const socket of sockets) socket.destroy();
    server.close(() => process.exit(0));
  });
