// Isolated local C3E QA. No request bytes, headers or credentials are inspected.
const net = require('node:net');
const port = Number(process.argv[2]);
const upstream = Number(process.argv[3] ?? 3108);
if (
  !Number.isInteger(port) ||
  port < 3113 ||
  port > 3199 ||
  !Number.isInteger(upstream) ||
  upstream < 3108 ||
  upstream > 3299 ||
  port === upstream
) {
  throw new Error('Explicit isolated C3E loopback ports are required');
}
const sockets = new Set();
const server = net.createServer((incoming) => {
  const outgoing = net.createConnection({ host: '127.0.0.1', port: upstream });
  sockets.add(incoming);
  sockets.add(outgoing);
  incoming.on('error', () => outgoing.destroy());
  outgoing.on('error', () => incoming.destroy());
  incoming.on('close', () => {
    sockets.delete(incoming);
    outgoing.destroy();
  });
  outgoing.on('close', () => {
    sockets.delete(outgoing);
    incoming.destroy();
  });
  incoming.pipe(outgoing);
  outgoing.pipe(incoming);
});
server.on('error', (error) => {
  console.error(JSON.stringify({ event: 'proxy_error', code: error.code }));
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () =>
  console.log(
    JSON.stringify({
      event: 'proxy_ready',
      port,
      destination: `127.0.0.1:${upstream}`,
    })
  )
);
function close() {
  for (const socket of sockets) socket.destroy();
  server.close(() => process.exit(0));
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
