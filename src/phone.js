'use strict';
// スマホ版（紙で練習）の画面。計算は plan.js・session.js・paper.js、入れ物とのやり取りは phone-backend.js。
// 画面は4つ：今日・レッスン・紙（スキャンして残す）・練習中。押したときの動きは data-action で決める。

const $ = (q) => document.querySelector(q);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ALL_EX = CURRICULUM.flatMap((l) => l.exercises.map((e) => ({ ...e, lesson: l })));
const EX = Object.fromEntries(ALL_EX.map((e) => [e.id, e]));
const MIN = 60000;

let S = {
  task: 'l0-read', task_set: false, days: {}, ex_progress: {}, scans: [], session: null,
  // sending … Drive アプリに渡して、保存できたかをまだ聞いていない紙
  sending: [], settings: { plan_min: Plan.DEFAULT_MIN, sound: true },
};
let todayKey = Habit.dateKey(new Date());
let view = 'today';
/** 演習の説明を開いているとき、その id と、戻る先 */
let learnId = null;
let learnFrom = 'lessons';
/** 今日は全部自由描き（土曜は最初からオン。PC 版と同じ） */
let freeOnly = new Date().getDay() === 6;
/** 動きで見せているお手本（1つだけ） */
let demo = null;
/** お知らせを出せるか（まだ聞いていなければ null） */
let notifyOk = null;
/** 「離れていた間も描いていた？」を聞いているときの { until, max } */
let away = null;
let scanning = false;

const session = () => (S.session && !S.session.finished ? S.session : null);
const task = () => Paper.current(S, ALL_EX);
const jpDate = (key) => {
  const d = Habit.parseKey(key);
  return `${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）`;
};
const clock = (ms) => new Date(ms).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
const fmt = (ms) => {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

// ---------- 保存 ----------
let saveTimer = null;
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  PhoneBackend.save(JSON.stringify(S)).catch((e) => toast(`記録を保存できませんでした：${e.message}`));
}
function save() {
  if (!saveTimer) saveTimer = setTimeout(saveNow, 300);
}

let toastTimer = null;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4500);
}

// ---------- 音 ----------
let audio = null;
function chime(last) {
  PhoneBackend.buzz().catch(() => {});
  if (!S.settings.sound) return;
  try { audio ||= new AudioContext(); } catch (_) { return; }
  (last ? [660, 880, 1175] : [880, 660]).forEach((f, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime + i * 0.22;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.65);
  });
}

// ---------- 今日のメニュー ----------
let menuKey = '';
let menu = [];
/** 今日のメニュー（同じ条件なら同じもの。ウォームアップは「引き直す」まで変えない） */
function buildMenu() {
  const rec = Paper.day(S, todayKey);
  const t = task();
  const cands = Paper.warmups(S, ALL_EX, WARMUP_FALLBACK);
  if (!rec.warmup_picks.length || rec.warmup_picks.some((id) => id === t.id || !cands.includes(id))) {
    rec.warmup_picks = Plan.pickWarmups(cands, t.id);
  }
  const key = JSON.stringify([todayKey, S.task, S.settings.plan_min, freeOnly, rec.warmup_picks, rec.checks.warmup]);
  if (key === menuKey) return menu;
  menuKey = key;
  const plan = FREE_PLAN[Habit.parseKey(todayKey).getDay()];
  const done = Paper.doneIds(S, ALL_EX);
  const ready = !plan.needs || CURRICULUM.find((l) => l.id === plan.needs).exercises.every((e) => e.optional || done.includes(e.id));
  menu = Plan.build({
    total: S.settings.plan_min,
    freeOnly,
    more: rec.checks.warmup, // ウォームアップが済んだ日の2回目は、課題から
    warmups: rec.warmup_picks.map((id) => EX[id]),
    task: { id: t.id, name: t.name, desc: t.desc, lessonTitle: t.lesson.title, learned: true, drawing: !!t.goal },
    free: ready ? plan : FREE_BASIC,
    memoryDue: 0,
    headDay: false,
  }).map((it) => ({ ...it, desc: Paper.text(it.desc) }));
  return menu;
}
const figOf = (it) => (it.exId && Examples.has(it.exId) ? it.exId : it.kind === 'free' ? Examples.forFree(it.freeTitle) : null);
const splitLabel = (it) => {
  const i = it.label.indexOf('：');
  return i < 0 ? [it.short, it.label] : [it.label.slice(0, i), it.label.slice(i + 1)];
};
const thumb = (id) => `<span class="thumb">${id ? Examples.svg(id) : ''}</span>`;

/** 今の課題を紙で描いた時間（目安があれば「25/40分」） */
function taskTime(ex) {
  const min = Progress.minutesOf(S, ex.id);
  return ex.goal && ex.goal.min ? `紙で描いた時間 ${min}/${ex.goal.min}分` : min ? `紙で描いた時間 ${min}分` : '';
}
/** 目安の時間に届いたら、次の課題をすすめる（数は PC 版か自分で確かめる） */
function nextCard() {
  const t = task();
  const n = Paper.nextTask(S, ALL_EX);
  if (!n || !t.goal || !t.goal.min || Progress.minutesOf(S, t.id) < t.goal.min) return '';
  return `<div class="card note"><p>「${esc(t.name)}」は、目安の${t.goal.min}分に届きました。</p>
    <button class="small" data-action="learn" data-id="${n.id}">次の課題「${esc(n.name)}」を見る</button></div>`;
}

function viewToday() {
  const items = buildMenu();
  const rec = Paper.day(S, todayKey);
  const s = session();
  const min = Paper.minutes(S, todayKey);
  const week = Habit.week(S.days, Habit.weekStart(todayKey), 7).done;
  const left = Paper.unsaved(S).length;
  const list = items.map((it) => {
    const [a, b] = splitLabel(it);
    const sub = it.kind === 'drawabox' ? taskTime(EX[it.exId]) : '';
    return `<li class="k-${it.key}">${figOf(it) ? thumb(figOf(it)) : ''}<div><span class="muted">${esc(a)}</span><b>${esc(b)}</b>${sub ? `<span class="muted">${esc(sub)}</span>` : ''}</div><em>${it.min}分</em></li>`;
  }).join('');
  const has = (kind) => items.some((it) => it.kind === kind);
  return `
    <header><h1>紙で練習</h1><span class="muted">${jpDate(todayKey)}</span><span class="pill">今週 紙で${week}日</span></header>
    ${s ? `<div class="card note row"><span>途中の練習があります<br><span class="muted">残り ${fmt(Session.remaining(s))}</span></span><button class="small primary" data-action="tab" data-tab="practice">続ける</button></div>` : ''}
    ${left ? `<div class="card note row"><span>まだ Drive に保存していない紙が${left}枚あります</span><button class="small" data-action="tab" data-tab="papers">見る</button></div>` : ''}
    ${S.task_set ? '' : `<div class="card note"><p>PC 版でもう進めているなら、今の課題を選んでください。はじめてなら、このままで大丈夫です。</p><button class="small" data-action="tab" data-tab="lessons">今の課題を選ぶ</button></div>`}
    ${min ? `<div class="card row"><span>今日は紙で <b>${min}分</b> 描きました</span>${rec.ok ? '<span class="pill ok">今日はOK</span>' : ''}</div>` : ''}
    ${nextCard()}
    <div class="card"><h2>${min ? 'もう少し描く？' : '今日は何分描く？'}</h2>
      <div class="mins">${Plan.MINUTES.map((m) => `<button data-action="min" data-min="${m}" class="${m === S.settings.plan_min ? 'on' : ''}"><b>${m}</b>分</button>`).join('')}</div>
      <label class="toggle"><input type="checkbox" data-change="free" ${freeOnly ? 'checked' : ''}>全部自由描き</label>
      <ol class="plan">${list}</ol>
      <div class="chips">${has('warmup') ? '<button class="link" data-action="reroll">ウォームアップを引き直す</button>' : ''}${has('drawabox') ? '<button class="link" data-action="tab" data-tab="lessons">課題を変える</button>' : ''}</div>
    </div>
    <div class="card"><h3>用意するもの</h3><p>${Paper.NEEDS}</p></div>
    <button class="primary big" data-action="start">始める</button>
    <label class="toggle"><input type="checkbox" data-change="sound" ${S.settings.sound ? 'checked' : ''}>区切りで音を鳴らす（オフなら振動だけ）</label>`;
}

// ---------- お手本の図 ----------
function figHtml(id) {
  if (!id) return '';
  return `<div class="card fig" data-fig="${esc(id)}">${Examples.svg(id)}${Demo.has(id) ? '<button class="link fig-more" data-action="demo">描く順番を動きで見る</button>' : ''}</div>`;
}
function toggleDemo(box) {
  const id = box.dataset.fig;
  if (demo) {
    demo.destroy();
    demo = null;
    box.outerHTML = figHtml(id);
    return;
  }
  box.innerHTML = '<div></div><button class="link fig-more" data-action="demo">図に戻す</button>';
  demo = Demo.player(box.firstElementChild, id, { loop: true });
}
const notesHtml = (id) => (id && Examples.notes(id).length ? `<div class="card"><h3>見るところ</h3><ul>${Examples.notes(id).map((n) => `<li>${esc(Paper.text(n))}</li>`).join('')}</ul></div>` : '');

// ---------- 練習中 ----------
function viewPractice() {
  const s = S.session;
  if (!s) return '';
  if (s.finished) return viewDone(s);
  const it = s.items[s.idx];
  const nx = s.items[s.idx + 1];
  const id = figOf(it);
  return `<div class="practice">
    <div class="side">
      <div class="bar">${s.items.map((x) => `<i class="k-${x.key}" style="flex:${x.min}"></i>`).join('')}</div>
      <div class="time" id="time"></div>
      <p class="now k-${it.key}">${esc(it.label)}</p>
      ${nx ? `<p class="muted center">次は ${esc(splitLabel(nx).join('：'))}（${nx.min}分）</p>` : ''}
      <div class="two"><button data-action="pause" id="pause"></button><button class="primary" data-action="next">${nx ? '次へ' : '終わる'}</button></div>
      <button class="link" data-action="finish" id="finish" style="width:100%">ここで終える</button>
    </div>
    <div class="main">
      ${figHtml(id)}
      <div class="card"><h3>やること</h3><p>${esc(it.desc)}</p></div>
      ${notesHtml(id)}
      ${it.exId ? `<button class="small" style="width:100%" data-action="learn" data-id="${it.exId}">${it.exId === 'l0-read' ? '要点を学ぶ' : '要点とやり方を読む'}</button>` : ''}
      <div class="card"><h3>紙のルール</h3><p>${Paper.RULES}</p></div>
      <p class="muted center">${notifyOk === false ? '描いている間、画面は消えません。お知らせがオフなので、画面を消すと区切りは鳴りません' : '描いている間、画面は消えません。消したり、ほかのアプリを見たりしても、区切りはお知らせで鳴ります'}</p>
    </div></div>`;
}
/** 毎回描き直すのは、時間・棒・ボタンの文字だけ */
function renderTime() {
  const s = session();
  const el = $('#time');
  const mini = $('#mini');
  if (s && mini) mini.textContent = `${s.running ? '練習中' : '一時停止中'} ${fmt(s.left)}`;
  if (!s || !el) return;
  el.textContent = fmt(s.left);
  el.classList.toggle('paused', !s.running);
  $('#pause').textContent = s.running ? '一時停止' : s.drawn ? '再開' : '始める';
  $('#finish').hidden = s.running;
  document.querySelectorAll('.bar i').forEach((b, i) => {
    const part = i < s.idx ? 1 : i > s.idx ? 0 : 1 - s.left / (s.items[i].min * MIN);
    b.style.setProperty('--fill', `${(part * 100).toFixed(1)}%`);
  });
}

function viewDone(s) {
  const min = Paper.minutes(S, s.day);
  return `
    <header><h1>おつかれさま</h1><span class="pill ok">${s.day === todayKey ? '今日' : jpDate(s.day)}は紙で${min}分</span></header>
    <div class="card"><h2>今回描いたもの</h2><ol class="plan" style="margin:0">${s.items.map((it, i) => {
    const [a, b] = splitLabel(it);
    const m = Math.round(s.got[i] / MIN);
    return `<li class="k-${it.key}"><div><span class="muted">${esc(a)}</span><b>${esc(b)}</b></div><em>${s.done[i] ? '✓ ' : ''}${m}/${it.min}分</em></li>`;
  }).join('')}</ol></div>
    <button class="primary big" data-action="scan">描いた紙をスキャンする</button>
    ${nextCard()}
    <button class="big" data-action="tab" data-tab="today">今日の画面に戻る</button>`;
}

/** 入れ物に、いまの状態を伝える（画面を消さない・離れている間の区切り） */
function tellNative() {
  const s = session();
  PhoneBackend.keepAwake(!!(s && s.running)).catch(() => {});
  PhoneBackend.bells(!s ? [] : Session.bells(s).map(({ i, at, last }) => {
    const nx = s.items[i + 1];
    return last
      ? { at, title: 'おつかれさま。時間です', text: '描いた紙をスキャンして残せます' }
      : { at, title: `次は ${splitLabel(nx)[1]}（${nx.min}分）`, text: `「${splitLabel(s.items[i])[1]}」の時間が終わりました` };
  })).catch(() => {});
}

let starting = false;
async function startSession() {
  if (starting) return;
  starting = true;
  if (session()) endSession();
  // 音は、押した直後でないと鳴らせるようにならない
  try { audio ||= new AudioContext(); audio.resume(); } catch (_) { /* 音が出せない環境 */ }
  const items = buildMenu().map((it) => ({ ...it }));
  notifyOk = await PhoneBackend.askNotify().catch(() => false);
  S.session = Session.create(items, todayKey);
  Session.start(S.session, Date.now());
  starting = false;
  tellNative();
  saveNow();
  show('practice');
}
function endSession() {
  const s = session();
  if (!s) return;
  if (!away) Session.pause(s, Date.now());
  Session.end(s);
  afterChange([]);
}
/** 項目が進んだ・止まったあと：記録に入れて、画面と入れ物に伝える */
function afterChange(ended, { quiet = false } = {}) {
  const s = S.session;
  Paper.record(S, s);
  if (ended.length && !quiet) chime(s.finished);
  tellNative();
  saveNow();
  if (view === 'practice') render();
  else if (s.finished) show('practice');
}

let lastSave = 0;
/** 時計を進める。離れていたら、進めずに聞く。quiet … 音を鳴らさない（離れている間に、お知らせで鳴っている） */
function step({ quiet = false } = {}) {
  const now = Date.now();
  const s = session();
  if (!s || !s.running || away) return;
  if (Session.isAway(s, now)) {
    askAway(s, now);
    return;
  }
  const ended = Session.tick(s, now);
  if (ended.length) afterChange(ended, { quiet });
  else if (now - lastSave > 10000) {
    lastSave = now;
    Paper.record(S, s);
    save();
  }
}
/** 前の日に止めたままの練習は、前の日の分として終える（PC 版と同じ） */
function closeStale() {
  const s = session();
  if (!s || s.running || s.day === todayKey) return;
  Session.end(s);
  Paper.record(S, s);
  save();
}
function loop() {
  if (document.hidden) return; // 見えていない間は進めない（戻ったときに、まとめて決める）
  step();
  renderTime();
  const k = Habit.dateKey(new Date());
  if (k !== todayKey) {
    todayKey = k;
    freeOnly = new Date().getDay() === 6;
    closeStale();
    render();
  }
}

// ---------- 離れていた間 ----------
function askAway(s, now) {
  away = { until: now, max: Session.awayMs(s, now), from: s.at };
  away.part = Math.max(1, Math.round(away.max / MIN / 2));
  PhoneBackend.keepAwake(false).catch(() => {});
  PhoneBackend.bells([]).catch(() => {});
  sheetAway();
}
const awayMin = () => Math.max(1, Math.round(away.max / MIN));
function sheetAway(part = false) {
  const m = awayMin();
  const capped = away.until - away.from > away.max + MIN;
  sheet(`
    <h2 style="margin:0">画面を離れていた間も、描いていましたか？</h2>
    <p class="muted">${away.until - away.from > 12 * 60 * MIN ? jpDate(S.session.day) : ''} ${clock(away.from)} から ${clock(away.until)} まで${capped ? `（数えられるのは、メニューの残りの${m}分まで）` : ''}</p>
    ${part ? `
      <div class="step"><button data-action="away-step" data-n="-1" aria-label="1分減らす">−</button><b>${away.part}分</b><button data-action="away-step" data-n="1" aria-label="1分増やす">＋</button></div>
      <button class="primary big" data-action="away" data-min="${away.part}">${away.part}分だけ描いていた</button>
      <button class="link" data-action="away-back">戻る</button>`
    : `
      <button class="primary big" data-action="away" data-min="all">描いていた（${m}分）</button>
      <div class="two">${m > 1 ? '<button data-action="away-part">一部だけ</button>' : ''}<button data-action="away" data-min="0">描いていない</button></div>`}`);
}
function answerAway(min) {
  const s = session();
  const { until, from, max } = away;
  const ms = min === 'all' ? max : Number(min) * MIN;
  away = null;
  closeSheet();
  const ended = Session.credit(s, until, ms);
  // 何時間も前の、前の日の練習は、そこで終わりにする
  if (s.day !== todayKey && until - from > 180 * MIN) Session.end(s);
  else if (ms > 0) Session.start(s, Date.now());
  afterChange(ended, { quiet: true });
  if (view !== 'practice') show('practice');
}

// ---------- 紙を残す ----------
/** 新しく撮った紙を付ける日：終えたばかりの練習の日（日付をまたいだとき）か、今日 */
function scanDay() {
  const s = S.session;
  return s && s.day === Habit.addDaysKey(todayKey, -1) && new Date().getHours() < 5 ? s.day : todayKey;
}
async function scan() {
  if (scanning) return;
  scanning = true;
  const s = session();
  if (s && s.running) {
    Session.pause(s, Date.now());
    afterChange([]);
  }
  saveNow();
  try {
    const added = Paper.addScans(S, await PhoneBackend.scan(), scanDay(), S.session);
    if (added.length || view === 'papers') show('papers');
  } catch (e) {
    show('papers');
    toast(`スキャンを開けませんでした（${e.message}）。下の「Drive アプリで撮る」が使えます`);
  }
  scanning = false;
  save();
}

function viewPapers() {
  const list = Paper.unsaved(S).filter((x) => !S.sending.includes(x.file));
  const sending = S.scans.filter((x) => S.sending.includes(x.file));
  const saved = S.scans.filter((x) => x.saved).reverse();
  const card = (x) => `<div class="card scan${list.length > 1 ? ' many' : ''}" data-file="${esc(x.file)}">
      <img class="sheet-img" src="${esc(PhoneBackend.scanSrc(x.file))}" alt="スキャンした紙 ${x.n}">
      <h3>どの練習の紙？</h3>
      <div class="chips">${Paper.KINDS.map((k) => `<button data-action="kind" data-kind="${k.id}" class="${k.id === x.kind ? 'on' : ''}">${k.label}</button>`).join('')}</div>
      <label class="row"><span>描いた日</span><input type="date" data-change="day" value="${x.day}" max="${todayKey}"></label>
      <div><h3>名前（自動で付く）</h3><p class="file">${esc(Paper.nameOf(S, x))}</p></div>
      <button class="link danger" data-action="remove">この紙を消す（撮り直すとき）</button>
    </div>`;
  return `
    <header><h1>描いた紙を残す</h1>${Paper.minutes(S, todayKey) ? `<span class="pill ok">今日 ${Paper.minutes(S, todayKey)}分</span>` : ''}</header>
    ${sending.length ? `<div class="card note"><p><b>Drive に保存できましたか？</b></p><p class="muted">${sending.map((x) => esc(Paper.nameOf(S, x))).join('<br>')}</p>
      <div class="two" style="margin-top:8px"><button data-action="sent" data-ok="0">まだ</button><button class="primary" data-action="sent" data-ok="1">保存できた</button></div></div>` : ''}
    ${list.map(card).join('')}
    ${list.length ? `<button class="primary big" data-action="send">Drive に保存（${list.length}枚）</button>
      <p class="muted center">Drive アプリの保存画面が開きます。アカウントと場所（お絵描き練習）を見て「保存」を押します</p>
      <button class="big" data-action="scan">もう1枚スキャン</button>`
    : `${sending.length ? '' : `<div class="card"><p>描いた紙を撮ると、傾きと影を直して、日付と種類の名前を付けます。それを Google ドライブに保存します。</p></div>`}
      <button class="${sending.length ? '' : 'primary '}big" data-action="scan">紙をスキャンする</button>`}
    <button class="link" style="width:100%" data-action="name-only">Drive アプリで撮る（名前だけコピー）</button>
    ${saved.length ? `<div class="card"><h3>保存した紙</h3><p class="muted">${Paper.KEEP_DAYS}日間はスマホにも残ります。押すと、もう一度保存できます</p>
      <div class="tiles">${saved.map((x) => `<button data-action="again" data-file="${esc(x.file)}"><img loading="lazy" src="${esc(PhoneBackend.scanSrc(x.file))}" alt=""><span>${esc(x.day.slice(5).replace('-', '/'))} ${esc(Paper.labelOf(x.kind))}</span></button>`).join('')}</div></div>` : ''}`;
}
async function sendToDrive() {
  const list = Paper.unsaved(S).filter((x) => !S.sending.includes(x.file));
  if (!list.length) return;
  S.sending = list.map((x) => x.file);
  saveNow();
  try {
    const r = await PhoneBackend.sendToDrive(list.map((x) => ({ file: x.file, name: Paper.nameOf(S, x) })));
    if (!r.drive) toast('Drive アプリが見つからないので、保存先を選ぶ画面を開きました');
  } catch (e) {
    S.sending = [];
    toast(`Drive アプリに渡せませんでした：${e.message}`);
  }
  save();
  render();
}
function answerSent(ok) {
  if (ok) for (const x of S.scans) if (S.sending.includes(x.file)) x.saved = todayKey;
  S.sending = [];
  save();
  render();
  if (ok) toast('保存した紙にしました。PC 版の作品フォルダが同じ場所なら、PC にも並びます');
}
function dropScans(files) {
  S.scans = S.scans.filter((x) => !files.includes(x.file));
  S.sending = S.sending.filter((f) => !files.includes(f));
  saveNow();
  PhoneBackend.deleteScans(files).catch(() => {});
}

/** Drive アプリで撮るとき：名前だけ作ってコピーする（番号は、コピーしたときに使ったことにする） */
let nameKind = 'drill';
function sheetName() {
  const day = scanDay();
  const next = { day, kind: nameKind, n: (Paper.day(S, day).papers || 0) + 1 };
  sheet(`<h2 style="margin:0">Drive アプリで撮る</h2>
    <div class="chips">${Paper.KINDS.map((k) => `<button data-action="name-kind" data-kind="${k.id}" class="${k.id === nameKind ? 'on' : ''}">${k.label}</button>`).join('')}</div>
    <p class="file">${esc(Paper.nameOf(S, next).replace(/\.jpg$/, ''))}</p>
    <p class="muted">Drive アプリの右下のカメラで撮り、名前に貼り付けます。形式は .jpg、場所は「お絵描き練習」を選びます</p>
    <button class="primary big" data-action="name-copy">名前をコピーして Drive アプリを開く</button>
    <button class="link" data-action="sheet-close">やめる</button>`);
}
async function copyName() {
  const day = scanDay();
  const rec = Paper.day(S, day);
  const name = Paper.nameOf(S, { day, kind: nameKind, n: (rec.papers || 0) + 1 }).replace(/\.jpg$/, '');
  closeSheet();
  try {
    await PhoneBackend.copyText(name);
    rec.papers = (rec.papers || 0) + 1;
    saveNow();
    await PhoneBackend.openDrive();
  } catch (e) {
    toast(`できませんでした：${e.message}`);
  }
}

// ---------- レッスン ----------
function viewLessons() {
  const done = Paper.doneIds(S, ALL_EX);
  const t = task();
  return `<header><h1>レッスン</h1></header>
    <p class="muted">今の課題より前は、終えたものとしてウォームアップに出ます。進み具合は、まだ PC 版とつながっていません</p>
    ${CURRICULUM.map((l) => `<details class="card" ${l.id === t.lesson.id ? 'open' : ''}><summary>${esc(l.title)} <span class="muted">${esc(l.name)}</span></summary>
      ${l.exercises.map((e) => `<button class="ex-row" data-action="learn" data-id="${e.id}">${Examples.has(e.id) ? thumb(e.id) : ''}<span><b>${esc(e.name)}</b><span class="muted">${esc(taskTime(EX[e.id]))}</span></span>${e.id === t.id ? '<span class="pill" style="flex:none">今の課題</span>' : done.includes(e.id) ? '<span class="muted" style="flex:none" aria-label="終えた">✓</span>' : ''}</button>`).join('')}</details>`).join('')}`;
}

function viewLearn() {
  const ex = EX[learnId];
  const L = LEARN[learnId];
  const x = (s) => esc(Paper.text(s));
  const id = Examples.has(ex.id) ? ex.id : null;
  const goal = ex.goal ? [ex.goal.count ? `描いた形 ${ex.goal.count}${ex.goal.unit || ''}` : '', ex.goal.min ? `描いた時間 ${ex.goal.min}分` : ''].filter(Boolean).join(' か ') : '';
  const s = session();
  return `
    <header><button class="small" data-action="learn-close">← 戻る</button><span class="muted">${esc(ex.lesson.title)}</span>${s ? '<span class="pill" id="mini"></span>' : ''}</header>
    <h1>${esc(ex.name)}</h1>
    <p>${x(ex.desc)}</p>
    ${figHtml(id)}
    ${notesHtml(id)}
    <div class="card learn"><p><b>なぜやるか</b><br>${x(L.why)}</p>${L.ideas.map((i) => `<div><h3>${x(i.t)}</h3><p>${x(i.d)}</p></div>`).join('')}</div>
    <div class="card learn"><div><h3>やり方</h3><ol>${L.how.map((t) => `<li>${x(t)}</li>`).join('')}</ol></div>
      <div><h3>よくある間違い</h3><ul>${L.mistakes.map((t) => `<li>${x(t)}</li>`).join('')}</ul></div>
      ${goal ? `<p class="muted">完了の目安：${esc(goal)}</p>` : ''}</div>
    <div class="card"><h2>確かめのクイズ</h2>
      ${L.quiz.map((q, i) => `<fieldset data-q="${i}"><legend>${i + 1}. ${x(q.q)}</legend>${q.c.map((c, j) => `<label><input type="radio" name="q${i}" value="${j}" data-change="quiz">${x(c)}</label>`).join('')}<p class="why" hidden></p></fieldset>`).join('')}</div>
    ${s ? '' : ex.id === task().id
    ? (ex.goal ? '' : `<button class="primary big" data-action="task" data-id="${Paper.nextTask(S, ALL_EX).id}">学んだので、次の課題へ進む</button>`)
    : `<button class="primary big" data-action="task" data-id="${ex.id}">これを今の課題にする</button>`}
    <button class="link" style="width:100%" data-action="url" data-url="${esc(ex.lesson.url)}">公式ページ（${esc(ex.lesson.title)}・英語）</button>
    <p class="muted">この説明は、Drawabox の考え方をこのアプリのために自分の言葉でまとめたものです。</p>`;
}
function answerQuiz(input) {
  const box = input.closest('fieldset');
  const q = LEARN[learnId].quiz[Number(box.dataset.q)];
  const right = Number(input.value) === q.a;
  const why = box.querySelector('.why');
  why.hidden = false;
  why.classList.toggle('right', right);
  why.textContent = `${right ? '正解。' : 'ちがいます。'}${Paper.text(q.why)}`;
}

// ---------- 画面の切り替え ----------
const VIEWS = { today: viewToday, practice: viewPractice, papers: viewPapers, lessons: viewLessons, learn: viewLearn };
function render() {
  if (demo) { demo.destroy(); demo = null; }
  $('#view').innerHTML = VIEWS[view]();
  document.body.classList.toggle('no-tabs', view === 'practice' || view === 'learn');
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === view));
  const n = Paper.unsaved(S).length;
  $('#tab-badge').hidden = !n;
  $('#tab-badge').textContent = n;
  renderTime();
}
function show(name) {
  view = name;
  render();
  $('#view').scrollTop = 0;
}
/** 描き直しても、見ていた位置を変えない */
function refresh() {
  const y = $('#view').scrollTop;
  render();
  $('#view').scrollTop = y;
}
function sheet(html) {
  $('#sheet-body').innerHTML = html;
  $('#sheet').hidden = false;
  $('#toast').hidden = true; // 下のボタンに重ならないように
}
function closeSheet() { $('#sheet').hidden = true; }

/** 戻るボタン */
function back() {
  if (away) return;
  if (!$('#sheet').hidden) closeSheet();
  else if (view === 'learn') show(learnFrom);
  else if (view === 'practice' && session() && session().running) act.pause();
  else if (view === 'today' || (view === 'practice' && session())) PhoneBackend.leave().catch(() => {});
  else show('today');
}

const scanOf = (el) => S.scans.find((x) => x.file === el.closest('[data-file]').dataset.file);
/** 押したときの動き（data-action の名前） */
const act = {
  tab: (d) => show(d.tab),
  min: (d) => { S.settings.plan_min = Number(d.min); save(); refresh(); },
  reroll: () => { Paper.day(S, todayKey).warmup_picks = []; save(); refresh(); },
  start: () => startSession(),
  pause: () => {
    const s = session();
    if (s.running) afterChange(Session.pause(s, Date.now()));
    else { Session.start(s, Date.now()); tellNative(); saveNow(); }
    renderTime();
  },
  next: () => {
    const s = session();
    const ended = Session.tick(s, Date.now());
    if (!ended.length) Session.next(s); // ちょうど時間で進んだところなら、二重に進めない
    afterChange(ended);
    $('#view').scrollTop = 0;
  },
  finish: () => endSession(),
  demo: (d, el) => toggleDemo(el.closest('.fig')),
  scan: () => scan(),
  send: () => sendToDrive(),
  sent: (d) => answerSent(d.ok === '1'),
  again: (d, el) => { scanOf(el).saved = ''; save(); show('papers'); },
  kind: (d, el) => { scanOf(el).kind = d.kind; save(); refresh(); },
  remove: (d, el) => {
    const x = scanOf(el);
    sheet(`<h2 style="margin:0">この紙の画像を消しますか？</h2><p class="file">${esc(Paper.nameOf(S, x))}</p>
      <div class="two"><button data-action="sheet-close">やめる</button><button class="primary" data-action="remove-ok" data-file="${esc(x.file)}">消す</button></div>`);
  },
  'remove-ok': (d) => { dropScans([d.file]); closeSheet(); refresh(); },
  'name-only': () => { const k = Paper.drawnKinds(S.session, scanDay()); nameKind = k[k.length - 1] || 'drill'; sheetName(); },
  'name-kind': (d) => { nameKind = d.kind; sheetName(); },
  'name-copy': () => copyName(),
  'sheet-close': () => closeSheet(),
  away: (d) => answerAway(d.min),
  'away-part': () => sheetAway(true),
  'away-back': () => sheetAway(),
  'away-step': (d) => { away.part = Math.min(awayMin(), Math.max(1, away.part + Number(d.n))); sheetAway(true); },
  learn: (d) => { if (view !== 'learn') learnFrom = view; learnId = d.id; show('learn'); },
  'learn-close': () => show(learnFrom),
  task: (d) => {
    S.task = d.id;
    S.task_set = true;
    save();
    show('today');
    toast(`今の課題を「${EX[d.id].name}」にしました`);
  },
  url: (d) => PhoneBackend.openUrl(d.url).catch((e) => toast(e.message)),
};
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action]');
  if (el && act[el.dataset.action]) act[el.dataset.action](el.dataset, el);
});
document.addEventListener('change', (ev) => {
  const el = ev.target;
  const kind = el.dataset.change;
  if (kind === 'free') { freeOnly = el.checked; refresh(); }
  else if (kind === 'sound') { S.settings.sound = el.checked; save(); }
  else if (kind === 'quiz') answerQuiz(el);
  else if (kind === 'day') {
    if (el.value && el.value <= todayKey) { Paper.moveScan(S, scanOf(el), el.value); save(); }
    refresh();
  }
});
document.addEventListener('visibilitychange', () => {
  step({ quiet: !document.hidden });
  if (document.hidden) {
    if (S.session) Paper.record(S, S.session);
    saveNow();
  } else loop();
});

// ---------- 起動 ----------
async function load() {
  const text = await PhoneBackend.load();
  if (!text) return S;
  const d = JSON.parse(text);
  return { ...S, ...d, settings: { ...S.settings, ...d.settings } };
}
(async () => {
  PhoneBackend.on('back', back);
  PhoneBackend.on('insets', (m) => { for (const k of ['top', 'bottom', 'left', 'right']) document.documentElement.style.setProperty(`--${k}`, `${m[k]}px`); });
  await PhoneBackend.ready();
  try {
    S = await load();
  } catch (e) {
    // 読めないまま使うと、空の記録で上書きしてしまう
    $('#view').textContent = `記録を読めませんでした。アプリを開き直してください（${e.message}）`;
    return;
  }
  closeStale();
  if (PhoneBackend.isApp) {
    // スキャン中にアプリが止められていたら、撮った紙がここで見つかる
    const files = await PhoneBackend.scans();
    const found = Paper.addScans(S, files, scanDay(), S.session);
    S.scans = S.scans.filter((x) => files.includes(x.file));
    S.sending = S.sending.filter((f) => files.includes(f));
    const old = Paper.expired(S, todayKey).map((x) => x.file);
    if (old.length) dropScans(old);
    view = found.length || S.sending.length ? 'papers' : session() ? 'practice' : 'today';
  } else if (session()) view = 'practice';
  render();
  loop();
  tellNative();
  setInterval(loop, 250);
})();
