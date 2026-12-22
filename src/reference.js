'use strict';
// お手本窓：資料を見る（反転・白黒・方眼・拡大）／SAI2 の上に重ねる（半透明・クリック透過）／
// 記憶で描く（見て覚える→隠して描く→重ねて比べる）／ずれの記録／
// ジェスチャードローイング／頭と箱のガイド／頭の角度ドリル。
// 練習記録（state.json）はメイン窓だけが書く（ここからはイベントで頼む）。ここの設定は localStorage に置く。

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const TAURI = window.__TAURI__;
const IN_TAURI = !!(TAURI && TAURI.core);
const win = () => TAURI.window.getCurrentWindow();
const invoke = (cmd, args) => TAURI.core.invoke(cmd, args);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MODES = ['image', 'memory', 'gesture', 'guide', 'drill', 'figure'];

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 3000);
}

// ---------- 設定 ----------
const PREF_KEY = 'oekaki-ref-prefs';
const DEFAULTS = {
  mode: 'image',
  overlay: false,
  flip: false,
  gray: false,
  grid: 0,
  opacity: 50,
  image: null, // 最後に開いた画像のパス
  gesture: { dir: null, sec: 60, count: 10 },
  memory: { look: 60, draw: 300 },
  guide: { type: 'head', yaw: 0, pitch: 0, roll: 0, persp: 30, w: 100, h: 100, d: 100, hidden: true, color: '#e0463a', ox: 0, oy: 0, size: 1 },
  // 頭の角度ドリル（ox・oy・size … 答え合わせのガイドの位置と大きさ。描く位置は毎回だいたい同じなので覚えておく）
  drill: { level: 'normal', show: 'figure', sec: 60, count: 5, ox: 0, oy: 0, size: 1, fold: false },
  // 人体（3D）。yaw・pitch・lens・light … 自由に見るときの角度とレンズと光の向き
  figure: { model: 'study', pose: 'stand', look: 'color', structure: false, yaw: 25, pitch: 8, lens: 50, light: -40, level: 'normal', kind: 'all', show: 'look', sec: 120, count: 3, fold: false, introSeen: false, models: [], vpds: [] },
  win: null, // { x, y, w, h }
};
function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    return {
      ...DEFAULTS, ...p,
      gesture: { ...DEFAULTS.gesture, ...(p.gesture || {}) },
      memory: { ...DEFAULTS.memory, ...(p.memory || {}) },
      guide: { ...DEFAULTS.guide, ...(p.guide || {}) },
      drill: { ...DEFAULTS.drill, ...(p.drill || {}) },
      figure: { ...DEFAULTS.figure, ...(p.figure || {}) },
    };
  } catch (_) {
    return structuredClone(DEFAULTS);
  }
}
const P = loadPrefs();
let prefTimer = null;
function savePrefs() {
  clearTimeout(prefTimer);
  prefTimer = setTimeout(flushPrefs, 200);
}
function flushPrefs() {
  clearTimeout(prefTimer);
  prefTimer = null;
  try { localStorage.setItem(PREF_KEY, JSON.stringify(P)); } catch (_) { /* 容量不足など */ }
}
window.addEventListener('pagehide', flushPrefs);

// ---------- 表示（拡大・移動） ----------
const img = $('#img');
const view = $('#view');
const stage = $('#stage');
const V = { s: 1, x: 0, y: 0, w: 0, h: 0 }; // 拡大率・位置・画像の元の大きさ
let imageSrc = null; // お手本モードで表示中の画像（ジェスチャー中も覚えておく）
let currentPath = null; // その画像のファイル（貼り付けた画像は null。記憶で描く予定に使う）

function applyView() {
  // 記憶で描くときは、原画そのままで比べる（反転・白黒・方眼はかけない）。見て覚える間は濃く
  const mem = document.body.dataset.mode === 'memory';
  view.style.transform = `translate(${V.x}px, ${V.y}px) scale(${V.s})`;
  img.style.transform = P.flip && !mem ? 'scaleX(-1)' : '';
  img.classList.toggle('gray', P.gray && !mem);
  img.style.opacity = P.overlay && !(mem && M.phase === 'look') ? P.opacity / 100 : 1;
  renderGrid();
}

function fit() {
  if (!V.w) return;
  const r = stage.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return;
  V.s = Math.min(r.width / V.w, r.height / V.h);
  V.x = (r.width - V.w * V.s) / 2;
  V.y = (r.height - V.h * V.s) / 2;
  applyView();
}

/**
 * 画像を表示する。true＝表示できた、false＝表示できなかった、null＝後から別の画像の表示が始まった
 * （古い読み込みの結果で、新しい画像を上書きしないため）
 */
let loadSeq = 0;
function setImage(src) {
  const my = ++loadSeq;
  return new Promise((resolve) => {
    img.onload = () => {
      if (my !== loadSeq) { resolve(null); return; }
      V.w = img.naturalWidth;
      V.h = img.naturalHeight;
      document.body.classList.add('has-image');
      fit();
      resolve(true);
    };
    img.onerror = () => {
      if (my !== loadSeq) { resolve(null); return; }
      toast('画像を表示できませんでした');
      img.removeAttribute('src');
      document.body.classList.remove('has-image');
      V.w = 0;
      renderGrid();
      resolve(false);
    };
    img.src = src;
  });
}

/** ファイルのパスから表示する（表示の許可を Rust にもらってから） */
async function srcFromPath(path) {
  if (!IN_TAURI) return path;
  await invoke('allow_asset_file', { path });
  return TAURI.core.convertFileSrc(path);
}

function replaceImageSrc(src) {
  if (imageSrc && imageSrc !== src && imageSrc.startsWith('blob:')) URL.revokeObjectURL(imageSrc);
  imageSrc = src;
}

/** 画像を開くよう頼まれた（起動時に前回の画像を出し直すのは、このときはやめる） */
let imageRequested = false;

async function showImagePath(path) {
  imageRequested = true;
  try {
    const src = await srcFromPath(path);
    const ok = await setImage(src);
    if (ok === null) return; // その間に別の画像が開かれた
    if (ok) {
      replaceImageSrc(src);
      currentPath = path;
      P.image = path;
      savePrefs();
      onImageChanged();
    } else if (imageSrc) {
      setImage(imageSrc); // 前の画像に戻す
    }
  } catch (e) {
    toast(String(e));
  }
}

function renderGrid() {
  const svg = $('#grid-svg');
  const n = Number(P.grid);
  const mode = document.body.dataset.mode;
  if (!n || !V.w || mode === 'guide' || mode === 'memory' || mode === 'drill') { svg.innerHTML = ''; return; }
  const x0 = V.x, y0 = V.y, w = V.w * V.s, h = V.h * V.s;
  let d = `M${x0},${y0}h${w}v${h}h${-w}Z`;
  for (let i = 1; i < n; i++) {
    d += `M${x0 + (w * i) / n},${y0}v${h}M${x0},${y0 + (h * i) / n}h${w}`;
  }
  svg.innerHTML = `<path d="${d}" fill="none" stroke="rgba(255,255,255,.8)" stroke-width="3"/>
    <path d="${d}" fill="none" stroke="rgba(47,95,158,.9)" stroke-width="1.2"/>`;
}

// ホイールで拡大縮小（カーソルの位置を中心に）、ドラッグで移動、ダブルクリックで全体
/** ドラッグ・ホイールで動かすガイド（ガイドのモード、ドリルの答え合わせ中）。無ければ null */
function movableGuide() {
  const mode = document.body.dataset.mode;
  if (mode === 'guide') return { g: P.guide, render: renderGuide };
  if (mode === 'drill' && D.phase === 'check') return { g: P.drill, render: renderDrillGuide };
  return null;
}

stage.addEventListener('wheel', (ev) => {
  if (ev.target.closest('#rec-panel, #m-msg, #g-done, #d-check, #d-done, #d-prompt')) return;
  ev.preventDefault();
  const r = stage.getBoundingClientRect();
  const px = ev.clientX - r.left, py = ev.clientY - r.top;
  const k = Math.pow(1.0015, -ev.deltaY);
  const mg = movableGuide();
  if (mg) {
    mg.g.size = Math.min(4, Math.max(0.2, mg.g.size * k));
    savePrefs();
    mg.render();
    return;
  }
  if (document.body.dataset.mode === 'drill') return;
  if (!V.w) return;
  const s = Math.min(20, Math.max(0.05, V.s * k));
  V.x = px - ((px - V.x) * s) / V.s;
  V.y = py - ((py - V.y) * s) / V.s;
  V.s = s;
  applyView();
}, { passive: false });

let drag = null;
stage.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 || ev.target.closest('button, input, #g-done, #rec-panel, #m-msg, #d-check, #d-done, #d-prompt')) return;
  const mg = movableGuide();
  if (!mg && document.body.dataset.mode === 'drill') return;
  drag = { x: ev.clientX, y: ev.clientY, vx: V.x, vy: V.y, ox: mg ? mg.g.ox : 0, oy: mg ? mg.g.oy : 0, mg };
  stage.setPointerCapture(ev.pointerId);
  stage.classList.add('panning');
});
stage.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
  if (drag.mg) {
    drag.mg.g.ox = drag.ox + dx;
    drag.mg.g.oy = drag.oy + dy;
    drag.mg.render();
  } else {
    V.x = drag.vx + dx;
    V.y = drag.vy + dy;
    applyView();
  }
});
const endDrag = () => {
  if (drag && drag.mg) savePrefs();
  drag = null;
  stage.classList.remove('panning');
};
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
stage.addEventListener('dblclick', (ev) => {
  if (ev.target.closest('button, input, #g-done, #rec-panel, #m-msg, #d-check, #d-done, #d-prompt')) return;
  const mg = movableGuide();
  if (mg) {
    mg.g.ox = 0; mg.g.oy = 0; mg.g.size = 1;
    savePrefs();
    mg.render();
  } else {
    fit();
  }
});

// ---------- モード ----------
function setMode(mode, force = false) {
  if (!MODES.includes(mode)) mode = 'image';
  if (!force && mode === document.body.dataset.mode) return;
  if (mode !== 'gesture' && G.running) endGestureEarly();
  if (mode !== 'drill' && D.phase !== 'idle') stopDrill();
  if (mode !== 'memory' && M.phase !== 'idle') stopMemory();
  resetRecPanel();
  document.body.dataset.mode = mode;
  $$('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  P.mode = mode;
  savePrefs();
  $('#g-done').hidden = true;
  if (mode === 'image' || mode === 'memory') {
    if (imageSrc) setImage(imageSrc);
    else { img.removeAttribute('src'); document.body.classList.remove('has-image'); V.w = 0; renderGrid(); }
  }
  if (mode === 'gesture') {
    img.removeAttribute('src');
    document.body.classList.remove('has-image');
    V.w = 0;
    renderGrid();
    updateGestureStatus();
  }
  if (mode === 'guide') renderGuide();
  if (mode === 'drill') renderDrill();
  if (typeof FigureUI !== 'undefined') FigureUI.onMode(mode);
  renderMemory();
  renderFocus();
  measureBar();
}

function setOverlay(on) {
  P.overlay = on;
  $('#overlay').checked = on;
  document.body.classList.toggle('overlay', on);
  document.documentElement.style.background = on ? 'transparent' : '';
  savePrefs();
  applyView();
}

// クリック透過（Rust 側が窓に設定し、'ref:through' で知らせてくる）
let through = false;
function applyThrough(on) {
  through = on;
  document.body.classList.toggle('through', on);
  $('#through-btn').classList.toggle('on', on);
  if (on && !P.overlay) setOverlay(true);
  // 透過中は記録の窓をクリックできないので隠し、戻したら出し直す
  if (on) closeRecPanel();
  else showRecPanel();
  measureBar();
  if (M.phase === 'draw' || M.phase === 'compare') renderMemory();
  if (document.body.dataset.mode === 'drill') renderDrill();
  if (document.body.dataset.mode === 'figure' && typeof FigureUI !== 'undefined') FigureUI.render();
}
async function setThrough(on) {
  if (!IN_TAURI) { applyThrough(on); return; }
  try {
    await invoke('set_click_through', { on });
  } catch (e) {
    toast(String(e));
  }
}

// バーの高さに合わせて表示部分を下げる
function measureBar() {
  const h = document.body.classList.contains('through') ? 0 : $('#bar').getBoundingClientRect().height;
  document.documentElement.style.setProperty('--bar-h', `${h}px`);
}
const resizeObs = new ResizeObserver(() => {
  measureBar();
  const mode = document.body.dataset.mode;
  if (mode === 'guide') renderGuide();
  else if (mode === 'drill') renderDrillGuide();
  else renderGrid();
});
resizeObs.observe(document.body);
resizeObs.observe($('#bar'));

// ---------- ジェスチャードローイング ----------
// counted：「描いた」に数えた写真の番号（同じ写真を◀▶で行き来しても1回だけ数える）
const G = { list: [], idx: 0, running: false, paused: false, endsAt: 0, remaining: 0, counted: new Set(), starting: 0 };
const GESTURE_MIN_MS = 5000; // これより短く飛ばした写真は数えない

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function updateGestureStatus() {
  const dir = P.gesture.dir;
  if (G.running) {
    $('#g-status').textContent = `${G.idx + 1} / ${G.list.length}枚${G.paused ? '（一時停止中）' : ''}`;
  } else {
    $('#g-status').textContent = dir ? dir.split(/[\\/]/).slice(-2).join('\\') : '写真のフォルダを選んでください';
  }
  $('#g-start').textContent = !G.running ? '開始' : G.paused ? '再開' : '一時停止';
}

async function chooseGestureDir() {
  if (!IN_TAURI) return;
  const r = await TAURI.dialog.open({ directory: true, multiple: false, title: 'ジェスチャー用の写真のフォルダ' });
  if (typeof r !== 'string') return;
  P.gesture.dir = r;
  savePrefs();
  updateGestureStatus();
}

async function startGesture() {
  if (!P.gesture.dir) { await chooseGestureDir(); if (!P.gesture.dir) return; }
  // フォルダを読んでいる間に、モードを変えたりもう一度押したりした場合は始めない
  const token = ++G.starting;
  $('#g-start').disabled = true;
  let items;
  try {
    items = await invoke('scan_folder', { dir: P.gesture.dir });
  } catch (e) {
    toast(String(e));
    return;
  } finally {
    if (token === G.starting) $('#g-start').disabled = false;
  }
  if (token !== G.starting || document.body.dataset.mode !== 'gesture' || G.running) return;
  if (!items.length) { toast('このフォルダには画像がありません'); return; }
  G.list = shuffle(items.map((i) => i.path)).slice(0, Number(P.gesture.count));
  G.idx = 0;
  G.counted = new Set();
  G.running = true;
  G.paused = false;
  $('#g-done').hidden = true;
  await showGestureImage();
}

async function showGestureImage() {
  const path = G.list[G.idx];
  G.remaining = Number(P.gesture.sec) * 1000;
  G.endsAt = Date.now() + G.remaining;
  G.shownAt = Date.now();
  $('#g-timer').hidden = false;
  renderGestureTime(G.remaining);
  updateGestureStatus();
  await setImage(TAURI.core.convertFileSrc(path)); // フォルダは scan_folder で表示を許可済み
  // 次の写真を先に読み込んでおく
  if (G.list[G.idx + 1]) new Image().src = TAURI.core.convertFileSrc(G.list[G.idx + 1]);
}

/** いまの写真を見ていた時間（一時停止中は数えない） */
function gestureElapsed() {
  const left = G.paused ? G.remaining : Math.max(0, G.endsAt - Date.now());
  return Number(P.gesture.sec) * 1000 - left;
}

/** 次の写真へ。5秒以上描いていたら「描いた」に数える */
function nextGesture(byTime) {
  if (!G.running) return;
  if (byTime || gestureElapsed() >= GESTURE_MIN_MS) G.counted.add(G.idx);
  if (G.idx >= G.list.length - 1) { finishGesture(); return; }
  G.idx++;
  beep();
  showGestureImage();
}
function prevGesture() {
  if (!G.running || G.idx === 0) return;
  if (gestureElapsed() >= GESTURE_MIN_MS) G.counted.add(G.idx);
  G.idx--;
  showGestureImage();
}
function togglePauseGesture() {
  if (G.paused) {
    G.endsAt = Date.now() + G.remaining;
    G.paused = false;
  } else {
    G.remaining = Math.max(0, G.endsAt - Date.now());
    G.paused = true;
  }
  updateGestureStatus();
}
function stopGesture() {
  G.running = false;
  G.paused = false;
  $('#g-timer').hidden = true;
  updateGestureStatus();
}

/** その日の記録に足してもらう（練習記録はメイン窓が書く） */
function recordGesture(count) {
  if (IN_TAURI && count > 0) {
    TAURI.event.emitTo('main', 'gesture-finished', { count, seconds: Number(P.gesture.sec) }).catch(() => {});
  }
}

/** 途中でやめるとき：いま描いている写真も5秒以上なら数えて、そこまでを記録する */
function endGestureEarly() {
  if (!G.running) return 0;
  if (gestureElapsed() >= GESTURE_MIN_MS) G.counted.add(G.idx);
  const n = G.counted.size;
  stopGesture();
  recordGesture(n);
  if (n > 0) toast(`ジェスチャーを途中で終えました（${n}枚を記録）`);
  return n;
}
const fmtSec = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}分${sec % 60 ? `${sec % 60}秒` : ''}` : `${sec}秒`);

function finishGesture() {
  const count = G.counted.size;
  stopGesture();
  beep(true);
  const sec = Number(P.gesture.sec);
  $('#g-done').innerHTML = `<div>おつかれさま</div><b>${count}枚</b><div class="muted">1枚 ${fmtSec(sec)}</div>
    <button class="primary" id="g-again">もう一度</button>`;
  $('#g-done').hidden = false;
  recordGesture(count);
}

function renderGestureTime(left) {
  const s = Math.ceil(left / 1000);
  const t = $('#g-timer');
  t.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  t.classList.toggle('soon', s <= 5);
}

setInterval(() => {
  if (!G.running || G.paused) return;
  const left = Math.max(0, G.endsAt - Date.now());
  renderGestureTime(left);
  if (left <= 0) nextGesture(true);
}, 200);

let audio = null;
function beep(done) {
  try {
    audio ||= new AudioContext();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = done ? 660 : 880;
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, audio.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.25);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.3);
  } catch (_) { /* 音が出せない環境 */ }
}

// ---------- 記憶で描く ----------
// idle（始める前）→ look（見て覚える）→ draw（隠して描く）→ compare（重ねて比べ、ずれを記録）
const M = { phase: 'idle', endsAt: 0 };
let focusTag = null; // 今回のねらい（メイン窓から）

const imageName = () => (currentPath ? currentPath.split(/[\\/]/).pop() : imageSrc ? '貼り付けた画像' : '');

function renderMemory() {
  document.body.dataset.mphase = M.phase;
  const has = !!imageSrc;
  const start = $('#m-start');
  start.textContent = { idle: '開始', look: '覚えた', draw: '描けた', compare: 'もう一度' }[M.phase];
  start.disabled = !has;
  $('#m-stop').hidden = M.phase === 'idle';
  syncRecButton();
  $('#m-stop').textContent = M.phase === 'compare' ? '終える' : 'やめる';
  $('#m-look').disabled = $('#m-draw').disabled = M.phase === 'look' || M.phase === 'draw';
  $('#m-status').textContent = has ? imageName() : '';
  const msg = $('#m-msg');
  msg.hidden = !(M.phase === 'idle' || M.phase === 'draw' || (M.phase === 'compare' && through));
  if (M.phase === 'idle') {
    msg.innerHTML = has
      ? `<b>${esc(imageName())}</b> を記憶で描きます<br>「開始」を押すと、まず${esc(fmtSec(Number(P.memory.look)))}見て覚えます。<br>そのあと絵を隠すので、見ないで描きます。<br><span class="muted">描き終えたら原画を出すので、重ねて比べてずれを記録します</span>`
      : 'お手本で絵を開いてから「記憶」に切り替えるか、<br>メイン窓の「今日の描き直し」から選んでください';
  } else if (M.phase === 'compare' && through) {
    msg.hidden = false;
    msg.innerHTML = '<b>原画を重ねて比べる</b><br>透過を戻す（Ctrl+Alt+Shift+O）と、ずれを記録する欄が出ます';
  } else if (M.phase === 'draw') {
    msg.innerHTML = `<b>見ないで描く</b><br>思い出せないところは空けておいてかまいません${Number(P.memory.draw) ? '' : '<br>描けたら上の「描けた」'}`
      + (through ? '<br><span class="muted">クリック透過中は Ctrl+Alt+Shift+O で戻せます</span>' : '');
  }
  const tip = $('#m-tip');
  tip.hidden = M.phase !== 'look';
  const f = focusTag && Study.TAG[focusTag];
  tip.textContent = f ? `ねらい：${f.label}　${f.tip}` : '覚えるところ：全体の傾き → 頭身 → 目の高さと大きさ → 線の強弱';
  const timed = M.phase === 'look' || (M.phase === 'draw' && Number(P.memory.draw) > 0);
  $('#m-timer').hidden = !timed;
  if (timed) renderMemoryTime();
  applyView();
}

function renderMemoryTime() {
  const s = Math.ceil(Math.max(0, M.endsAt - Date.now()) / 1000);
  const t = $('#m-timer');
  t.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  t.classList.toggle('soon', s <= 5);
}

function setPhase(phase) {
  M.phase = phase;
  const sec = phase === 'look' ? Number(P.memory.look) : phase === 'draw' ? Number(P.memory.draw) : 0;
  M.endsAt = sec ? Date.now() + sec * 1000 : 0;
  if (phase === 'compare') {
    // まだ SAI2 に描いているかもしれないので、透過はそのまま。透過を戻したら記録の窓が出る
    openRecPanel('memory');
  } else {
    resetRecPanel();
  }
  renderMemory();
}

/** 次の段階へ（「開始」「覚えた」「描けた」「もう一度」、時間切れ） */
function advanceMemory() {
  if (!imageSrc) return;
  if (M.phase === 'idle' || M.phase === 'compare') { setPhase('look'); return; }
  if (M.phase === 'look') { beep(); setPhase('draw'); return; }
  if (M.phase === 'draw') { beep(true); setPhase('compare'); }
}

function stopMemory() {
  M.phase = 'idle';
  M.endsAt = 0;
  resetRecPanel();
  renderMemory();
}

setInterval(() => {
  if (!M.endsAt || (M.phase !== 'look' && M.phase !== 'draw')) return;
  renderMemoryTime();
  if (Date.now() >= M.endsAt) advanceMemory();
}, 200);

/** 画像が替わったら、記憶で描く途中のものはやめる */
function onImageChanged() {
  resetRecPanel();
  if (M.phase !== 'idle') stopMemory();
  else renderMemory();
}

function renderFocus() {
  const f = focusTag && Study.TAG[focusTag];
  const mode = document.body.dataset.mode;
  $('#focus-row').hidden = !f || !(mode === 'image' || mode === 'memory');
  if (f) {
    $('#focus-label').textContent = f.label;
    $('#focus-tip').textContent = f.tip;
  }
  measureBar();
}

// ---------- ずれの記録 ----------
// active … 書きかけの記録がある（閉じても残る。記録したり、画像やモードが替わったら消える）
const R = { kind: 'copy', tags: [], recall: 0, sending: false, active: false };

function buildRecTags() {
  const groups = [];
  for (const t of Study.MISTAKE_TAGS) {
    let g = groups.find((x) => x.name === t.group);
    if (!g) groups.push((g = { name: t.group, tags: [] }));
    g.tags.push(t);
  }
  $('#rec-tags').innerHTML = groups.map((g) => `<div class="rec-group"><span>${esc(g.name)}</span>${g.tags
    .map((t) => `<button type="button" data-tag="${esc(t.id)}" title="${esc(t.tip)}">${esc(t.label)}</button>`).join('')}</div>`).join('');
  $('#rec-recall-btns').innerHTML = Study.RECALL
    .map((r) => `<button type="button" class="small" data-recall="${r.v}">${esc(r.label)}</button>`).join(' ');
}

function renderRecInfo() {
  const memory = R.kind === 'memory';
  $('#rec-title').textContent = memory ? '記憶で描いた絵と原画を比べる' : '模写と原画を比べる';
  $('#rec-recall').hidden = !memory;
  const name = imageName();
  $('#rec-info').textContent = !imageSrc
    ? '原画が開かれていません。原画を開いてから記録してください。'
    : currentPath
      ? `原画：${name}　${memory ? '思い出せた度合いで、次に描く日が決まります' : '記録すると、明日この絵を記憶で描く予定に入ります'}`
      : '貼り付けた画像は、記憶で描く予定に入れられません（ずれだけ記録します）。予定に入れるには、画像をファイルに保存して開いてください。';
  $$('#rec-tags [data-tag]').forEach((b) => b.classList.toggle('on', R.tags.includes(b.dataset.tag)));
  $$('#rec-recall-btns [data-recall]').forEach((b) => b.classList.toggle('on', Number(b.dataset.recall) === R.recall));
  $('#rec-overlay').classList.toggle('primary', P.overlay);
  $('#rec-save').disabled = !imageSrc || R.sending;
}

/** 記録の窓を新しく始める（透過中は、透過を戻したときに出す） */
function openRecPanel(kind) {
  R.kind = kind;
  R.tags = [];
  R.recall = 0;
  R.sending = false;
  R.active = true;
  $('#rec-note').value = '';
  $('#rec-msg').textContent = '';
  showRecPanel();
}

/** 書きかけの記録の窓を出す（閉じても、選んだものは残っている） */
function showRecPanel() {
  if (!R.active || through) { syncRecButton(); return; }
  $('#rec-panel').hidden = false;
  renderRecInfo();
  syncRecButton();
}

/** 隠すだけ（選んだものは残す） */
function closeRecPanel() {
  $('#rec-panel').hidden = true;
  syncRecButton();
}

/** 書きかけの記録を捨てる */
function resetRecPanel() {
  R.active = false;
  closeRecPanel();
}

/** 比べる段階で記録の窓を閉じたときは、「記録する」ボタンで開き直せるようにする */
function syncRecButton() {
  const b = $('#m-rec');
  if (b) b.hidden = !(M.phase === 'compare' && R.active && $('#rec-panel').hidden);
}

async function saveRecord() {
  if (!imageSrc || R.sending) return;
  if (R.kind === 'memory' && !R.recall) {
    $('#rec-msg').textContent = '「思い出して描けた？」を選んでください';
    return;
  }
  const payload = {
    kind: R.kind,
    path: currentPath,
    tags: Study.cleanTags(R.tags),
    note: $('#rec-note').value.trim().slice(0, 200),
    recall: R.recall,
  };
  if (!IN_TAURI) { toast('アプリ版で記録できます'); return; }
  R.sending = true;
  renderRecInfo();
  try {
    await TAURI.event.emitTo('main', 'study:record', payload);
  } catch (e) {
    R.sending = false;
    renderRecInfo();
    toast('記録できませんでした：' + e);
    return;
  }
  resetRecPanel();
  if (R.kind === 'memory') stopMemory();
  // メイン窓が記録したら、次に描く日を知らせてくる（'study:recorded'）
}

$('#rec-tags').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-tag]');
  if (!b) return;
  const id = b.dataset.tag;
  R.tags = R.tags.includes(id) ? R.tags.filter((x) => x !== id) : Study.cleanTags([...R.tags, id]);
  renderRecInfo();
});
$('#rec-recall-btns').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-recall]');
  if (!b) return;
  R.recall = Number(b.dataset.recall);
  $('#rec-msg').textContent = '';
  renderRecInfo();
});
$('#rec-save').addEventListener('click', saveRecord);
$('#rec-close').addEventListener('click', () => {
  closeRecPanel();
  if (R.kind === 'memory' && M.phase === 'compare') renderMemory();
});
$('#rec-overlay').addEventListener('click', () => {
  setOverlay(!P.overlay);
  renderRecInfo();
});
// 日本語入力の変換を確定する Enter では記録しない
$('#rec-note').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !ev.isComposing && ev.keyCode !== 229) saveRecord();
});
$('#rec-btn').addEventListener('click', () => {
  if (!imageSrc) { toast('先に原画を開いてください'); return; }
  if (R.active && R.kind === 'copy') showRecPanel();
  else openRecPanel('copy');
});
$('#m-rec').addEventListener('click', showRecPanel);
$('#mem-btn').addEventListener('click', () => {
  if (!imageSrc) { toast('先に絵を開いてください'); return; }
  setMode('memory');
});
$('#m-start').addEventListener('click', advanceMemory);
$('#m-stop').addEventListener('click', stopMemory);
$('#m-look').addEventListener('change', (e) => { P.memory.look = Number(e.target.value); savePrefs(); renderMemory(); });
$('#m-draw').addEventListener('change', (e) => { P.memory.draw = Number(e.target.value); savePrefs(); renderMemory(); });
$('#m-opacity').addEventListener('input', (e) => {
  P.opacity = Number(e.target.value);
  $('#opacity').value = P.opacity;
  $('#opacity-v').textContent = `${P.opacity}%`;
  savePrefs();
  applyView();
});

// ---------- ガイド ----------
const GUIDE_INPUTS = ['yaw', 'pitch', 'roll', 'persp', 'w', 'h', 'd'];
function renderGuide() {
  const g = P.guide;
  document.body.dataset.guide = g.type;
  const svg = $('#guide-svg');
  const r = stage.getBoundingClientRect();
  if (!r.width) return;
  const base = {
    yaw: g.yaw, pitch: g.pitch, roll: g.roll, persp: g.persp / 100,
    cx: r.width / 2 + g.ox, cy: r.height / 2 + g.oy,
    scale: Math.min(r.width, r.height) * 0.3 * g.size,
  };
  if (g.type === 'box') {
    const line = svgLine(g.color, g.hidden);
    const b = Guide.box({ ...base, w: g.w / 100, h: g.h / 100, d: g.d / 100 });
    // 隠れ線を先に描いて、見える線を上に重ねる
    let out = '';
    for (const e of b.edges.filter((x) => x.hidden)) out += line(e.points, true);
    for (const e of b.edges.filter((x) => !x.hidden)) out += line(e.points, false);
    svg.innerHTML = out;
  } else {
    svg.innerHTML = headSvg(base, g.color, g.hidden);
  }
}

/** 線を SVG にする関数（白いふち付き）。showHidden=false なら隠れ線は描かない */
function svgLine(color, showHidden, halo = 2) {
  const poly = (pts) => pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
  return (pts, hidden, width = 2) => {
    if (hidden && !showHidden) return '';
    const dash = hidden ? 'stroke-dasharray="6 5" opacity=".55"' : '';
    return `<polyline points="${poly(pts)}" fill="none" stroke="rgba(255,255,255,.7)" stroke-width="${width + halo}" ${dash} stroke-linecap="round" stroke-linejoin="round"/>
      <polyline points="${poly(pts)}" fill="none" stroke="${color}" stroke-width="${width}" ${dash} stroke-linecap="round" stroke-linejoin="round"/>`;
  };
}

/** 頭のガイド（球の輪郭・中心線・目の高さの線・顔の向き）の SVG */
function headSvg(base, color, showHidden, width = 2) {
  const line = svgLine(color, showHidden);
  const h = Guide.head(base);
  let out = `<circle cx="${h.outline.cx}" cy="${h.outline.cy}" r="${h.outline.r}" fill="none" stroke="rgba(255,255,255,.7)" stroke-width="${width + 2}"/>
    <circle cx="${h.outline.cx}" cy="${h.outline.cy}" r="${h.outline.r}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
  for (const l of h.lines.filter((x) => x.hidden)) out += line(l.points, true, width);
  for (const l of h.lines.filter((x) => !x.hidden)) out += line(l.points, false, l.kind === 'eye' ? width * 1.375 : width);
  return out;
}

function syncGuideInputs() {
  const g = P.guide;
  $('#gd-type').value = g.type;
  for (const k of GUIDE_INPUTS) $(`#gd-${k}`).value = g[k];
  $('#gd-hidden').checked = g.hidden;
  $('#gd-color').value = g.color;
}


// ---------- 頭の角度ドリル ----------
// phase: idle（始める前・終わった後）→ draw（お題を見て描く）→ check（ガイドを重ねて答え合わせ）→ draw … → idle
// 記録はメイン窓が書く（1つ答え合わせするたびに 'headdrill:record' で送る）。
// お題の選び方に使う自分の記録は、この窓の localStorage にも置く。
const D = { phase: 'idle', idx: 0, cur: null, endsAt: 0, flashT: null, score: null, tags: [], results: [], wasThrough: false };
const DRILL_HIST_KEY = 'oekaki-headdrill-hist';

function drillHistory() {
  try {
    const h = JSON.parse(localStorage.getItem(DRILL_HIST_KEY) || '[]');
    return Array.isArray(h) ? h : [];
  } catch (_) {
    return [];
  }
}
function pushDrillHistory(rec) {
  const h = drillHistory();
  h.push({ yaw: rec.yaw, pitch: rec.pitch, roll: rec.roll, score: rec.score });
  try { localStorage.setItem(DRILL_HIST_KEY, JSON.stringify(h.slice(-300))); } catch (_) { /* 容量不足など */ }
}

const drillAngles = () => ({ yaw: D.cur.yaw, pitch: D.cur.pitch, roll: D.cur.roll });

/** 右上の小さなお題の図 */
function renderMini() {
  const show = P.drill.show === 'figure' || (P.drill.show === 'flash' && !D.flashGone);
  $('#d-mini').style.display = show ? '' : 'none';
  if (!show) return;
  $('#d-mini').innerHTML = headSvg({ ...drillAngles(), persp: 0.3, cx: 60, cy: 60, scale: 40 }, '#2f5f9e', false, 2);
}

/** 答え合わせのガイド（ドラッグ・ホイールで、描いた頭に合わせる） */
function renderDrillGuide() {
  const svg = $('#guide-svg');
  if (document.body.dataset.mode !== 'drill' || D.phase !== 'check' || !D.cur) { svg.innerHTML = ''; return; }
  const r = stage.getBoundingClientRect();
  if (!r.width) return;
  const g = P.drill;
  svg.innerHTML = headSvg({
    ...drillAngles(), persp: P.guide.persp / 100,
    cx: r.width / 2 + g.ox, cy: r.height / 2 + g.oy,
    scale: Math.min(r.width, r.height) * 0.3 * g.size,
  }, P.guide.color, true);
}

function renderDrillStatus() {
  const n = Number(P.drill.count);
  $('#d-status').textContent = D.phase === 'idle' ? '' : `${Math.min(D.idx + 1, n)} / ${n}`;
  $('#d-start').hidden = D.phase !== 'idle';
  $('#d-stop').hidden = D.phase === 'idle';
  for (const id of ['#d-level', '#d-show', '#d-sec', '#d-count']) $(id).disabled = D.phase !== 'idle';
}

function renderDrill() {
  const mode = document.body.dataset.mode;
  const on = mode === 'drill';
  $('#d-intro').hidden = !on || D.phase !== 'idle' || !$('#d-done').hidden;
  $('#d-prompt').hidden = !on || D.phase !== 'draw';
  $('#d-check').hidden = !on || D.phase !== 'check' || through;
  renderDrillStatus();
  renderDrillGuide();
}

function drillTime() {
  if (D.phase !== 'draw') return;
  const left = Math.max(0, D.endsAt - Date.now());
  const s = Math.ceil(left / 1000);
  const t = $('#d-time');
  t.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  t.classList.toggle('soon', s <= 5);
  if (left <= 0) toCheck();
}
setInterval(drillTime, 200);

function startDrill() {
  D.idx = 0;
  D.results = [];
  D.cur = null;
  D.wasThrough = false;
  $('#d-done').hidden = true;
  nextHead();
}

async function nextHead() {
  D.cur = HeadDrill.pick(P.drill.level, drillHistory(), Math.random, D.cur);
  D.phase = 'draw';
  D.score = null;
  D.tags = [];
  D.flashGone = P.drill.show === 'words';
  clearTimeout(D.flashT);
  if (P.drill.show === 'flash') D.flashT = setTimeout(() => { D.flashGone = true; if (D.phase === 'draw') renderMini(); }, HeadDrill.FLASH_MS);
  D.endsAt = Date.now() + Number(P.drill.sec) * 1000;
  $('#d-words').textContent = HeadDrill.describe(D.cur);
  renderMini();
  renderDrill();
  drillTime();
  // 答え合わせのために外した透過を、描くときに戻す
  if (D.wasThrough && !through) { D.wasThrough = false; await setThrough(true); }
}

/** 時間になった（か「描けた」）：ガイドを重ねて答え合わせ */
async function toCheck() {
  if (D.phase !== 'draw') return;
  clearTimeout(D.flashT);
  D.phase = 'check';
  beep();
  if (!P.overlay) setOverlay(true); // 下の SAI2 の絵に重ねる
  if (through) { D.wasThrough = true; await setThrough(false); } // ガイドを動かせるように
  $('#d-check-words').textContent = HeadDrill.describe(D.cur);
  renderDrillCheck();
  renderDrill();
}

function renderDrillCheck() {
  $('#d-check').classList.toggle('folded', !!P.drill.fold);
  $('#d-fold').textContent = P.drill.fold ? 'ひらく' : 'たたむ';
  $('#d-scores').innerHTML = HeadDrill.SCORES.map((s) => `<button data-score="${s.v}" class="${D.score === s.v ? 'on' : ''}">${s.label}</button>`).join('');
  $('#d-tags').innerHTML = HeadDrill.TAGS.map((t) => `<button data-tag="${t.id}" class="${D.tags.includes(t.id) ? 'on' : ''}" title="${esc(t.tip)}">${esc(t.label)}</button>`).join('');
  const last = D.tags[D.tags.length - 1];
  $('#d-tip').textContent = last ? `次は：${HeadDrill.TAG[last].tip}` : '';
  $('#d-msg').textContent = '';
  $('#d-next').textContent = D.idx + 1 >= Number(P.drill.count) ? '記録して終わる' : '記録して次へ';
}

function recordHead() {
  if (D.phase !== 'check') return;
  if (D.score === null) { $('#d-msg').textContent = 'どうだったかを選んでください'; return; }
  const rec = { ...drillAngles(), level: P.drill.level, show: P.drill.show, sec: Number(P.drill.sec), score: D.score, tags: HeadDrill.cleanTags(D.tags) };
  pushDrillHistory(rec);
  D.results.push(rec);
  if (IN_TAURI) TAURI.event.emitTo('main', 'headdrill:record', rec).catch(() => {});
  D.idx++;
  if (D.idx >= Number(P.drill.count)) finishDrill();
  else nextHead();
}

function finishDrill() {
  D.phase = 'idle';
  beep(true);
  const s = HeadDrill.summary(D.results);
  const good = D.results.filter((r) => r.score === 2).length;
  const tips = s.tags.slice(0, 2).map((t) => `<li><b>${esc(t.label)}</b>（${t.n}回）：${esc(t.tip)}</li>`).join('');
  $('#d-done').innerHTML = `<div>おつかれさま</div><b>${s.n}こ</b>
    <div class="muted">合っていた ${good} ／ 少しずれた ${D.results.filter((r) => r.score === 1).length} ／ 大きくずれた ${D.results.filter((r) => r.score === 0).length}</div>
    ${tips ? `<ul class="d-sum">${tips}</ul>` : ''}
    <div><button class="primary" id="d-again">もう一度</button> <button id="d-close-done">閉じる</button></div>`;
  $('#d-done').hidden = false;
  renderDrill();
}

/** やめる（答え合わせ済みの分は記録してある） */
function stopDrill() {
  clearTimeout(D.flashT);
  D.phase = 'idle';
  if (D.results.length) toast(`頭の角度ドリルをやめました（${D.results.length}こを記録）`);
  renderDrill();
}

// ---------- 操作 ----------
$$('.mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('#overlay').addEventListener('change', (e) => {
  setOverlay(e.target.checked);
  if (!e.target.checked && through) setThrough(false);
});
$('#through-btn').addEventListener('click', () => setThrough(!through));
$('#close-btn').addEventListener('click', async () => {
  endGestureEarly();
  if (D.phase !== 'idle') stopDrill();
  if (IN_TAURI) await rememberWindow();
  flushPrefs();
  if (IN_TAURI) win().close(); else window.close();
});
$('#open-btn').addEventListener('click', async () => {
  if (!IN_TAURI) return;
  const r = await TAURI.dialog.open({
    multiple: false,
    title: 'お手本の画像',
    filters: [{ name: '画像', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
  });
  if (typeof r === 'string') showImagePath(r);
});
$('#flip').addEventListener('change', (e) => { P.flip = e.target.checked; savePrefs(); applyView(); });
$('#gray').addEventListener('change', (e) => { P.gray = e.target.checked; savePrefs(); applyView(); });
$('#grid').addEventListener('change', (e) => { P.grid = Number(e.target.value); savePrefs(); renderGrid(); });
$('#opacity').addEventListener('input', (e) => {
  P.opacity = Number(e.target.value);
  $('#opacity-v').textContent = `${P.opacity}%`;
  $('#m-opacity').value = P.opacity;
  savePrefs();
  applyView();
});
$('#fit-btn').addEventListener('click', fit);

$('#g-dir-btn').addEventListener('click', chooseGestureDir);
$('#g-sec').addEventListener('change', (e) => { P.gesture.sec = Number(e.target.value); savePrefs(); });
$('#g-count').addEventListener('change', (e) => { P.gesture.count = Number(e.target.value); savePrefs(); });
$('#g-start').addEventListener('click', () => (G.running ? togglePauseGesture() : startGesture()));
$('#g-next').addEventListener('click', () => nextGesture(false));
$('#g-prev').addEventListener('click', prevGesture);
$('#g-done').addEventListener('click', (e) => { if (e.target.id === 'g-again') startGesture(); });

$('#gd-type').addEventListener('change', (e) => { P.guide.type = e.target.value; savePrefs(); renderGuide(); });
for (const k of GUIDE_INPUTS) {
  $(`#gd-${k}`).addEventListener('input', (e) => { P.guide[k] = Number(e.target.value); savePrefs(); renderGuide(); });
}
$('#gd-hidden').addEventListener('change', (e) => { P.guide.hidden = e.target.checked; savePrefs(); renderGuide(); });
$('#gd-color').addEventListener('input', (e) => { P.guide.color = e.target.value; savePrefs(); renderGuide(); });
$('#gd-reset').addEventListener('click', () => {
  Object.assign(P.guide, { yaw: 0, pitch: 0, roll: 0, ox: 0, oy: 0, size: 1 });
  syncGuideInputs();
  savePrefs();
  renderGuide();
});

$('#d-level').addEventListener('change', (e) => { P.drill.level = e.target.value; savePrefs(); });
$('#d-show').addEventListener('change', (e) => { P.drill.show = e.target.value; savePrefs(); });
$('#d-sec').addEventListener('change', (e) => { P.drill.sec = Number(e.target.value); savePrefs(); });
$('#d-count').addEventListener('change', (e) => { P.drill.count = Number(e.target.value); savePrefs(); });
$('#d-start').addEventListener('click', startDrill);
$('#d-stop').addEventListener('click', stopDrill);
$('#d-drawn').addEventListener('click', toCheck);
$('#d-next').addEventListener('click', recordHead);
$('#d-fold').addEventListener('click', () => { P.drill.fold = !P.drill.fold; savePrefs(); renderDrillCheck(); });
$('#d-scores').addEventListener('click', (e) => {
  const b = e.target.closest('[data-score]');
  if (!b) return;
  D.score = Number(b.dataset.score);
  renderDrillCheck();
});
$('#d-tags').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tag]');
  if (!b) return;
  const id = b.dataset.tag;
  D.tags = D.tags.includes(id) ? D.tags.filter((t) => t !== id) : HeadDrill.cleanTags([...D.tags, id]);
  renderDrillCheck();
});
$('#d-done').addEventListener('click', (e) => {
  if (e.target.id === 'd-again') startDrill();
  if (e.target.id === 'd-close-done') { $('#d-done').hidden = true; renderDrill(); }
});

// 右下のつまみで窓の大きさを変える
$('#grip').addEventListener('pointerdown', (ev) => {
  ev.preventDefault();
  if (IN_TAURI) win().startResizeDragging('SouthEast').catch(() => {});
});

// Ctrl+V で画像を貼り付け（ブラウザで右クリック→画像をコピー したものなど）
document.addEventListener('paste', (ev) => {
  const item = [...(ev.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (!item) return;
  const blob = item.getAsFile();
  if (!blob) return;
  const mode = document.body.dataset.mode;
  if (mode !== 'image' && mode !== 'memory') setMode('image');
  const src = URL.createObjectURL(blob);
  imageRequested = true;
  setImage(src).then((ok) => {
    if (ok) {
      replaceImageSrc(src);
      currentPath = null;
      onImageChanged();
    } else {
      URL.revokeObjectURL(src);
    }
  });
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('#rec-panel').hidden) { $('#rec-close').click(); return; }
  if (ev.target.closest('input, select')) return;
  if (document.body.dataset.mode !== 'image') return;
  if (ev.key === 'f' || ev.key === 'F') { $('#flip').click(); }
  else if (ev.key === 'g' || ev.key === 'G') { $('#gray').click(); }
  else if (ev.key === '0') { fit(); }
});

// ---------- 窓の位置と大きさ ----------
async function rememberWindow() {
  try {
    const w = win();
    if (await w.isMinimized()) return;
    const [pos, size, scale] = await Promise.all([w.outerPosition(), w.innerSize(), w.scaleFactor()]);
    if (pos.x <= -30000 || pos.y <= -30000 || !size.width || !size.height) return;
    P.win = { x: pos.x, y: pos.y, w: size.width / scale, h: size.height / scale };
    savePrefs();
  } catch (_) { /* 閉じかけなど */ }
}

// ---------- 起動 ----------
async function init() {
  $('#flip').checked = P.flip;
  $('#gray').checked = P.gray;
  $('#grid').value = String(P.grid);
  $('#opacity').value = P.opacity;
  $('#opacity-v').textContent = `${P.opacity}%`;
  $('#g-sec').value = String(P.gesture.sec);
  $('#g-count').value = String(P.gesture.count);
  $('#m-look').value = String(P.memory.look);
  $('#m-draw').value = String(P.memory.draw);
  $('#m-opacity').value = P.opacity;
  $('#d-level').value = P.drill.level;
  $('#d-show').value = P.drill.show;
  $('#d-sec').value = String(P.drill.sec);
  $('#d-count').value = String(P.drill.count);
  buildRecTags();
  syncGuideInputs();
  setOverlay(P.overlay);

  // メイン窓のボタンで選んだ内容（Rust が読み込み前に入れておく）
  const req = window.__REF_OPEN__ || {};

  setMode(P.mode, true);

  if (IN_TAURI) {
    // 開いている途中に届いた指定を取りこぼさないよう、イベントを先に受けられるようにする
    await Promise.all([
      TAURI.event.listen('ref:through', (e) => applyThrough(!!e.payload)),
      TAURI.event.listen('ref:open', (e) => {
        invoke('take_pending_open').catch(() => {}); // 届いたので、取り置きは消す
        applyOpen(e.payload || {});
      }),
      // メイン窓が記録し終えたら、次に描く日などを知らせてくる
      TAURI.event.listen('study:recorded', (e) => {
        const m = e.payload && e.payload.message;
        if (m) toast(m);
      }),
    ]).catch(() => {});
    // エクスプローラーから画像をドロップ
    TAURI.webview.getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type !== 'drop') return;
      const path = (e.payload.paths || []).find((p) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(p));
      if (!path) { toast('画像ファイル（PNG・JPG など）をドロップしてください'); return; }
      const mode = document.body.dataset.mode;
      if (mode !== 'image' && mode !== 'memory') setMode('image');
      showImagePath(path);
    });
    let t = null;
    const later = () => { clearTimeout(t); t = setTimeout(rememberWindow, 400); };
    win().onMoved(later);
    win().onResized(later);
    try {
      applyThrough(await invoke('get_click_through'));
    } catch (_) { /* 古い版 */ }
    // ショートカットが使えないときは、透過中の案内を変える
    invoke('shortcut_status').then((msg) => {
      if (msg) $('#through-hint').textContent = 'クリック透過中　メイン窓の「クリック透過を解除」で戻せます';
    }).catch(() => {});
    // 前回の画像（ファイルが残っていれば）。待たずに後から出す
    if (P.image && !req.image) {
      const path = P.image;
      srcFromPath(path).then((src) => {
        if (imageSrc || imageRequested) return; // その間に別の画像が開かれた（開くよう頼まれた）
        imageSrc = src;
        currentPath = path;
        const mode = document.body.dataset.mode;
        if (mode === 'image' || mode === 'memory') setImage(src);
        renderMemory();
      }).catch(() => {});
    }
  }
  await applyOpen(req);
  if (IN_TAURI) {
    const pending = await invoke('take_pending_open').catch(() => null);
    if (pending) await applyOpen(pending);
  }
  measureBar();
}

/** メイン窓から「この内容で」と頼まれたとき */
async function applyOpen(req) {
  if ('focus' in req) {
    focusTag = req.focus && Study.TAG[req.focus] ? req.focus : null;
    renderFocus();
  }
  if (req.guide) {
    P.guide.type = req.guide;
    syncGuideInputs();
    savePrefs();
  }
  if (req.mode && req.mode !== document.body.dataset.mode) setMode(req.mode);
  else if (req.guide && document.body.dataset.mode === 'guide') renderGuide();
  if (req.image) {
    const mode = document.body.dataset.mode;
    if (mode !== 'image' && mode !== 'memory') setMode('image');
    await showImagePath(req.image);
  }
  renderMemory();
}

init();
