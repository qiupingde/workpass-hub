// Local QA only: transparent TCP forwarding. Never parses or logs request bytes.
const net = require('node:net');
const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 3113 || port > 3199) {
  throw new Error(
    'A dedicated local QA port between 3113 and 3199 is required'
  );
}
const sockets = new Set();
const server = net.createServer((incoming) => {
  const outgoing = net.createConnection({ host: '127.0.0.1', port: 3108 });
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
  console.log(JSON.stringify({ event: 'proxy_ready', port }))
);
function close() {
  for (const socket of sockets) socket.destroy();
  server.close(() => process.exit(0));
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
