// テンプレートの絵（src-tauri/templates・src/templates）を作り直す：node tools/make-templates.cjs
// templates.js を直したときだけ使う。画面なしの Edge で描く（日本語の字は Noto Sans JP）。
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9448;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'oekaki-templates-'));
  const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 80 && !page; i++) {
    await wait(250);
    page = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (waiting.has(d.id)) { waiting.get(d.id)(d.result); waiting.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const root = path.join(__dirname, '..');
  const save = (rel, url) => {
    if (!url) return;
    const b = Buffer.from(url.split(',')[1], 'base64');
    fs.writeFileSync(path.join(root, rel), b);
    console.log(rel, `${Math.round(b.length / 1024)}KB`);
  };
  await run(`${fs.readFileSync(path.join(__dirname, 'templates.js'), 'utf8')};0`);
  for (const t of await run('TEMPLATES.ids')) {
    const r = await run(`TEMPLATES.draw(${JSON.stringify(t)})`);
    console.log(t, `${r.w}x${r.h}`);
    save(`src-tauri/templates/${t}-frame.png`, r.frame);
    save(`src-tauri/templates/${t}-guide.png`, r.guide);
    save(`src/templates/${t}.png`, r.thumb);
  }
  send('Browser.close');
  await wait(800);
  edge.kill();
  fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
