import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';

if (process.env.TENANT_DELAY_SYNTHETIC !== '1')
  throw new Error('Requires explicit isolated synthetic fixture');
const dir = 'work/business-journey-20261029/payslip-new-person-20261105';
const args = JSON.parse(
  readFileSync(`${dir}/private-tenant-args.json`, 'utf8')
);
let held = false,
  released = false,
  closed = false,
  delivered = false,
  pending = null;
const result = () => ({ held, released, closed, delivered });
const output = () =>
  writeFileSync(`${dir}/delay-proxy-result.json`, JSON.stringify(result()));
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:3668');
  if (url.pathname === '/__qa/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(result()));
    return;
  }
  if (url.pathname === '/__qa/release') {
    if (!held || released) {
      res.writeHead(409);
      res.end();
      return;
    }
    released = true;
    if (pending && !pending.res.destroyed) {
      pending.res.writeHead(pending.status, pending.headers);
      pending.res.end(pending.body);
      delivered = true;
    }
    output();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(result()));
    return;
  }
  const shouldHold =
    !held &&
    req.method === 'GET' &&
    url.pathname === '/api/hr/payroll-windows' &&
    url.searchParams.get('view') === 'payroll' &&
    url.searchParams.get('id') === args.payrollId &&
    url.searchParams.get('companyId') === args.companyId;
  const upstream = http.request(
    {
      hostname: '127.0.0.1',
      port: 3669,
      path: req.url,
      method: req.method,
      headers: req.headers,
    },
    (up) => {
      if (!shouldHold || up.statusCode !== 200) {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
        return;
      }
      const chunks = [];
      up.on('data', (chunk) => chunks.push(chunk));
      up.on('end', () => {
        const body = Buffer.concat(chunks);
        if (body.length > 1_000_000) {
          res.writeHead(502);
          res.end();
          return;
        }
        held = true;
        pending = { res, status: up.statusCode, headers: up.headers, body };
        output();
      });
    }
  );
  upstream.on('error', () => {
    if (!res.headersSent && !res.destroyed) {
      res.writeHead(502);
      res.end();
    }
  });
  if (shouldHold)
    res.on('close', () => {
      if (held && !released) {
        closed = true;
        output();
      }
    });
  req.pipe(upstream);
});
server.listen(3668, '127.0.0.1', () =>
  console.log('Isolated delayed payroll proxy ready')
);
