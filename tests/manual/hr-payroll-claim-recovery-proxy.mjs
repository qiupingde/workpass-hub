import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import http from 'node:http';

const f = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (
  !f.synthetic ||
  f.origin !== 'http://127.0.0.1:3591' ||
  !f.environment.DATABASE_URL.includes(
    '/work/payroll-claim-setting-browser/run-'
  )
)
  throw Error('Wrong fixture');
const child = spawn(process.execPath, ['.output/server/index.mjs'], {
  env: {
    ...process.env,
    ...f.environment,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    NITRO_HOST: '127.0.0.1',
    PORT: '3592',
    NITRO_PORT: '3592',
  },
  stdio: 'inherit',
  windowsHide: true,
});
const log = 'work/payroll-claim-setting-browser/loss-proxy.log';
let firstKey;
const proxy = http.createServer((req, res) => {
  let chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    let payload;
    try {
      payload = JSON.parse(body.toString());
    } catch {}
    const target =
      req.method === 'POST' &&
      req.url === '/api/hr/payroll-settlement' &&
      payload?.action === 'claimSetting.save';
    const upstream = http.request(
      {
        hostname: '127.0.0.1',
        port: 3592,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (u) => {
        if (target) {
          let response = [];
          u.on('data', (c) => response.push(c));
          u.on('end', () => {
            const raw = Buffer.concat(response);
            let data;
            try {
              data = JSON.parse(raw.toString());
            } catch {}
            if (
              !firstKey &&
              u.statusCode === 200 &&
              data?.code === 0 &&
              data?.data?.id === f.companyId
            ) {
              firstKey = payload.data.idempotencyKey;
              appendFileSync(
                log,
                'first response: server success, response dropped\n'
              );
              res.destroy();
              return;
            }
            appendFileSync(
              log,
              `retry: same-key=${firstKey === payload?.data?.idempotencyKey}, status=${u.statusCode}, success=${data?.code === 0}\n`
            );
            res.writeHead(u.statusCode, u.headers);
            res.end(raw);
          });
        } else {
          res.writeHead(u.statusCode, u.headers);
          u.pipe(res);
        }
      }
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    upstream.end(body);
  });
});
proxy.listen(3591, '127.0.0.1', () =>
  console.log('Synthetic fault proxy on 127.0.0.1:3591')
);
for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    proxy.close();
    child.kill();
    process.exit(0);
  });
child.on('exit', () => process.exit(1));
