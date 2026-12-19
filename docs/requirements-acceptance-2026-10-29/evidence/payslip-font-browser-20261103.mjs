import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, resolve } from 'node:path';

const dir = 'work/business-journey-20261029/payslip-font-browser';
const chunk = readdirSync('.output/server/_ssr').find(
  (x) =>
    x.startsWith('router-') &&
    readFileSync(`.output/server/_ssr/${x}`, 'utf8').includes(
      'var script_fonts_default = '
    )
);
if (!chunk) throw Error('built CSS missing');
const js = readFileSync(`.output/server/_ssr/${chunk}`, 'utf8');
const match = js.match(/var script_fonts_default = ("(?:\\.|[^"\\])*");/);
if (!match) throw Error('CSS extraction failed');
const css = JSON.parse(match[1]);
const source = readFileSync('src/server/hr/employee-payslip.ts', 'utf8');
const stack = source.match(/body\{font-family:([^;]+);max-width:800px/);
if (!stack) throw Error('payslip stack missing');
const samples = [
  ['Noto Sans Bengali', 'বেতন'],
  ['Noto Sans Myanmar', 'လစာ'],
  ['Noto Sans Thai', 'เงินเดือน'],
  ['Noto Sans Devanagari', 'वेतन'],
  ['Noto Sans Tamil', 'சம்பளம்'],
];
const doc = `<!doctype html><meta charset="utf-8"><style>${css}body{font-family:${stack[1]}}</style><h1>Employee payslip / 工资条</h1>${samples.map(([name, text]) => `<p>${name}: ${text}</p>`).join('')}<pre id="status">pending</pre><script>Promise.all(${JSON.stringify(samples)}.map(async ([font,text])=>({font, loaded:(await document.fonts.load('16px "'+font+'"',text)).some(f=>f.status==='loaded')}))).then(result=>document.querySelector('#status').textContent=JSON.stringify(result)).catch(e=>document.querySelector('#status').textContent='FAIL '+e.message)</script>`;
const seen = [];
const server = createServer((req, res) => {
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(doc);
    return;
  }
  const name = basename(new URL(req.url, 'http://localhost').pathname);
  if (
    !req.url.startsWith('/assets/') ||
    !/^noto-sans-[\w-]+\.woff2$/.test(name)
  ) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data = readFileSync(resolve('.output/public/assets', name));
    seen.push(name);
    res.setHeader('Content-Type', 'font/woff2');
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const args = [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  `--user-data-dir=${resolve(dir, 'chrome-profile')}`,
  '--virtual-time-budget=10000',
  '--dump-dom',
  `http://127.0.0.1:${port}/`,
];
const chrome = spawn(
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args,
  { windowsHide: true }
);
let out = '';
chrome.stdout.on('data', (c) => (out += c));
chrome.stderr.on('data', () => {});
const code = await new Promise((r) => chrome.on('exit', r));
server.close();
const result = out.match(/<pre id="status">([^<]+)<\/pre>/);
if (code !== 0 || !result) throw Error('Chrome returned no test result');
const fonts = JSON.parse(result[1]);
const proof = {
  browser: 'Chrome headless',
  source: 'built CSS and payslip font-family',
  fonts,
  loadedAssetCount: new Set(seen).size,
};
if (fonts.some((x) => !x.loaded) || proof.loadedAssetCount < 5)
  throw Error(JSON.stringify(proof));
writeFileSync(`${dir}/proof.json`, JSON.stringify(proof, null, 2));
console.log(JSON.stringify(proof));
