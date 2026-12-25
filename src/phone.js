'use strict';
// スマホ版（紙で練習）の画面。計算は plan.js・session.js・paper.js・drive.js・connect.js・sync.js・backup.js、入れ物とのやり取りは phone-backend.js。
// 画面：今日・レッスン・紙（スキャンして残す）・作品（ドライブの絵）・練習中・模写の絵を足す・ドライブとつなぐ・記録の控えと PC 版。押したときの動きは data-action で決める。

const $ = (q) => document.querySelector(q);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ALL_EX = CURRICULUM.flatMap((l) => l.exercises.map((e) => ({ ...e, lesson: l })));
const EX = Object.fromEntries(ALL_EX.map((e) => [e.id, e]));
const MIN = 60000;

let S = {
  task: 'l0-read', task_set: false, days: {}, ex_progress: {}, scans: [], session: null,
  // sending … Drive アプリに渡して、保存できたかをまだ聞いていない紙
  // connect … ドライブとつなぐ手順の途中（connect.js）
  // pc … 最後に読んだ PC 版の進み具合（sync.js）、backup … 最後に取った記録の控え（backup.js）
  sending: [], drive: { roots: [], off: [] }, mine: {}, studies: {}, pc: null, backup: null, connect: null, settings: { plan_min: Plan.DEFAULT_MIN, sound: true },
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
/**
 * ドライブから読んだもの（記録には入れない）。email … つないでいるアドレス、lists … { フォルダの id: 一覧 }、at … 読んだ時刻、
 * kept … スマホに置いてある模写の絵、bad … 開けなかった絵（くじに入れない）、shared … 共有されたフォルダ（まだ読んでいなければ null）、reading … 読んでいるところ、fill … 絵を置いているところ
 */
const D = { email: '', lists: {}, at: {}, kept: new Set(), bad: new Set(), shared: null, reading: false, fill: null, error: '', media: 'all', limit: 40 };
let drawing = false;
/** 模写の絵を足しているところ { n, all }・足した結果の言葉・一覧に出す枚数 */
let adding = null;
let addNote = '';
let mineLimit = 30;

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
/** 記録を読み終えたか。読む前や読めなかったときは、空の記録で上書きしないよう、保存も操作もさせない */
let loaded = false;
let saveTimer = null;
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!loaded) return;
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
const COPY_TITLE = '分析模写';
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
  const key = JSON.stringify([todayKey, S.task, S.settings.plan_min, freeOnly, rec.warmup_picks, rec.checks.warmup, !!rec.copy_pick]);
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
    // 模写する絵を選んだ日は、自由描きの時間に模写する
    free: rec.copy_pick ? { title: COPY_TITLE, desc: COPY_DESC } : ready ? plan : FREE_BASIC,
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

/** その演習を描いた時間（目安があれば「25/40分」）。PC 版の進み具合を読んであれば、PC で描いた分も足す */
function taskTime(ex) {
  const t = Sync.total(S, ex.id);
  const min = Math.floor(t.sec / 60);
  const paper = Math.floor(t.paper / 60);
  const goal = ex.goal && ex.goal.min ? `/${ex.goal.min}` : '';
  if (!S.pc) return goal || min ? `紙で描いた時間 ${min}${goal}分` : '';
  const count = ex.goal && ex.goal.count && t.count ? `${Progress.countWord(ex)} ${t.count}/${ex.goal.count}${ex.goal.unit || ''}` : '';
  return [count, goal || min ? `描いた時間 ${min}${goal}分${paper ? `（紙${paper}分）` : ''}` : ''].filter(Boolean).join('・');
}
/** 目安の時間に届いたら、次の課題をすすめる（数は PC 版か自分で確かめる） */
function nextCard() {
  const t = task();
  const n = Paper.nextTask(S, ALL_EX);
  if (!n || !t.goal || !t.goal.min || Sync.total(S, t.id).sec < t.goal.min * 60) return '';
  return `<div class="card note"><p>「${esc(t.name)}」は、目安の${t.goal.min}分に届きました。</p>
    <button class="small" data-action="learn" data-id="${n.id}">次の課題「${esc(n.name)}」を見る</button></div>`;
}

/** 今週描いた日。PC 版の進み具合を読んであれば、合わせて週の目標と比べる */
function weekPill() {
  if (!S.pc) return `今週 紙で${Habit.week(S.days, Habit.weekStart(todayKey), 7).done}日`;
  const w = Sync.week(S, todayKey);
  return `今週 ${w.done + w.rest}/${w.target}日${w.achieved ? ' 達成' : ''}`;
}
/** PC 版で、今日記憶で描く予定になっている絵（スマホにもある絵なら、描いたあとで見られる） */
function memoryCard() {
  const due = Sync.memoryDue(S, todayKey);
  if (!due.length) return '';
  const all = copyItems();
  const base = (rel) => rel.split('/').pop();
  return `<div class="card"><h3>記憶で描く予定（PC 版から）</h3><p class="muted">見ないで描いてから、見比べます。どれくらい思い出せたかは、PC 版の「ずれを記録」で付けると、次の予定が決まります</p>
    <ul class="memo">${due.slice(0, 3).map((m) => {
    const same = all.filter((i) => i.name === base(m.rel));
    const x = same.length === 1 ? same[0] : null; // 同じ名前の別の絵を、まちがえて見せない
    return `<li><span>${esc(base(m.rel))}</span>${x ? `<button class="link" data-action="copy-zoom" data-id="${esc(x.path)}">描いたあとで見る</button>` : ''}</li>`;
  }).join('')}</ul>${due.length > 3 ? `<p class="muted">ほか${due.length - 3}枚</p>` : ''}</div>`;
}

function viewToday() {
  const items = buildMenu();
  const rec = Paper.day(S, todayKey);
  const s = session();
  const min = Paper.minutes(S, todayKey);
  const left = Paper.unsaved(S).length;
  const list = items.map((it) => {
    const [a, b] = splitLabel(it);
    const sub = it.kind === 'drawabox' ? taskTime(EX[it.exId]) : '';
    return `<li class="k-${it.key}">${figOf(it) ? thumb(figOf(it)) : ''}<div><span class="muted">${esc(a)}</span><b>${esc(b)}</b>${sub ? `<span class="muted">${esc(sub)}</span>` : ''}</div><em>${it.min}分</em></li>`;
  }).join('');
  const has = (kind) => items.some((it) => it.kind === kind);
  return `
    <header><h1>紙で練習</h1><span class="muted">${jpDate(todayKey)}</span><span class="pill${S.pc && Sync.week(S, todayKey).achieved ? ' ok' : ''}">${weekPill()}</span></header>
    ${s ? `<div class="card note row"><span>途中の練習があります<br><span class="muted">残り ${fmt(Session.remaining(s))}</span></span><button class="small primary" data-action="tab" data-tab="practice">続ける</button></div>` : ''}
    ${left ? `<div class="card note row"><span>まだ Drive に保存していない紙が${left}枚あります</span><button class="small" data-action="tab" data-tab="papers">見る</button></div>` : ''}
    ${S.task_set ? '' : `<div class="card note"><p>PC 版でもう進めているなら、今の課題を選んでください。はじめてなら、このままで大丈夫です。</p><div class="two"><button class="small" data-action="tab" data-tab="lessons">今の課題を選ぶ</button><button class="small" data-action="link">PC 版から読む</button></div></div>`}
    ${Backup.remind(S) ? `<div class="card note row"><span>記録の控えを、しばらく取っていません<br><span class="muted">スマホの故障や、アプリの入れ直しに備えて</span></span><button class="small" data-action="link">控えを取る</button></div>` : ''}
    ${min ? `<div class="card row"><span>今日は紙で <b>${min}分</b> 描きました</span>${rec.ok ? '<span class="pill ok">今日はOK</span>' : ''}</div>` : ''}
    ${nextCard()}
    <div class="card"><h2>${min ? 'もう少し描く？' : '今日は何分描く？'}</h2>
      <div class="mins">${Plan.MINUTES.map((m) => `<button data-action="min" data-min="${m}" class="${m === S.settings.plan_min ? 'on' : ''}"><b>${m}</b>分</button>`).join('')}</div>
      <label class="toggle"><input type="checkbox" data-change="free" ${freeOnly ? 'checked' : ''}>全部自由描き</label>
      <ol class="plan">${list}</ol>
      <div class="chips">${has('warmup') ? '<button class="link" data-action="reroll">ウォームアップを引き直す</button>' : ''}${has('drawabox') ? '<button class="link" data-action="tab" data-tab="lessons">課題を変える</button>' : ''}</div>
    </div>
    ${copyCard()}
    ${memoryCard()}
    <div class="card"><h3>用意するもの</h3><p>${Paper.NEEDS}</p></div>
    <button class="primary big" data-action="start">始める</button>
    <label class="toggle"><input type="checkbox" data-change="sound" ${S.settings.sound ? 'checked' : ''}>区切りで音を鳴らす（オフなら振動だけ）</label>
    <button class="link" style="width:100%" data-action="link">記録の控え・PC 版とつなぐ</button>`;
}

// ---------- 模写する絵 ----------
const driveItems = () => Drive.copyItems(S, D.lists).filter((i) => !D.bad.has(i.path));
const copyItems = () => [...Drive.mineItems(S), ...driveItems()];
/** もうスマホの中にある絵か */
const onPhone = (id) => !!S.mine[id] || D.kept.has(id);
const copySrc = (id) => (S.mine[id] ? PhoneBackend.mineSrc(id) : PhoneBackend.driveSrc('copy', id));
/** 一覧から無くなった絵でも、名前は出せるように */
const copyInfo = (id) => copyItems().find((i) => i.path === id) || { path: id, name: (S.studies[id] || {}).name || '', folder: '' };
function copyCard() {
  const d = Paper.day(S, todayKey);
  const offer = d.copy_offer || [];
  const n = copyItems().length;
  if (!n && !offer.length && !(D.email && Drive.roots(S, 'copy').length)) {
    return PhoneBackend.isApp ? `<div class="card row"><div><h3>模写する絵</h3><span class="muted">${adding ? '絵を足しています…' : '先に絵を選んでおくと、ここで3枚引けます'}</span></div><button class="small" data-action="mine">絵を選ぶ</button></div>` : '';
  }
  if (!offer.length) {
    return `<div class="card"><div class="row"><div><h3>模写する絵</h3><span class="muted">${n ? `${n}枚から3枚` : D.reading ? 'フォルダを読んでいます…' : 'フォルダに絵が見つかりません'}</span></div>
      <button class="small" data-action="${n ? 'draw' : 'drive'}" ${drawing ? 'disabled' : ''}>${drawing ? '引いています…' : n ? '引く' : 'フォルダを見る'}</button></div>
      <button class="link" data-action="mine">絵を足す・外す</button></div>`;
  }
  const again = (d.copy_rerolls || 0) < Study.REROLLS_PER_DAY;
  return `<div class="card"><h3>模写する絵</h3><p class="muted">${d.copy_pick ? '自由描きの時間に、この絵を模写します' : '1枚選ぶと、自由描きの時間に出ます'}</p>
    <div class="tiles copy">${offer.map((id) => `<button data-action="copy-open" data-id="${esc(id)}" class="${id === d.copy_pick ? 'on' : ''}" aria-label="${esc(copyInfo(id).name)}"><img src="${esc(copySrc(id))}" alt=""></button>`).join('')}</div>
    <div class="chips">${again ? `<button class="link" data-action="draw" ${drawing ? 'disabled' : ''}>${drawing ? '引いています…' : '引き直す（今日1回だけ）'}</button>` : ''}${d.copy_pick ? '<button class="link" data-action="copy-none">模写しない</button>' : ''}<button class="link" data-action="mine">絵を足す・外す</button></div></div>`;
}
/** 3枚引く。電波が無ければ、スマホに置いてある絵から */
async function draw() {
  if (drawing) return;
  drawing = true;
  refresh();
  const day = todayKey;
  const d = Paper.day(S, day);
  const old = d.copy_offer || [];
  const make = (items) => Study.makeOffer(items, S, day, { exclude: old });
  let offer = [];
  // 自分で足した絵だけなら、電波は要らない
  let off = !copyItems().every((i) => onPhone(i.path)) && !(await PhoneBackend.driveNet().catch(() => ({}))).online;
  if (!off) {
    try {
      // 開けない絵が混じっていたら、それを外して引き直す
      let ok = false;
      for (let i = 0; i < 5 && !ok; i++) {
        offer = make(copyItems());
        ok = (await Promise.all(offer.map(keepOne))).every(Boolean);
      }
      if (!ok) offer = offer.filter(onPhone);
    } catch (e) {
      off = true;
    }
  }
  if (off) offer = make(copyItems().filter((i) => onPhone(i.path)));
  drawing = false;
  if (!offer.length) {
    refresh();
    toast(off ? '電波が無く、スマホに置いてある絵もありません。電波のあるところで、もう一度引いてください' : '開ける絵が見つかりませんでした');
    return;
  }
  if (old.length) d.copy_rerolls = (d.copy_rerolls || 0) + 1;
  d.copy_offer = offer;
  if (!offer.includes(d.copy_pick)) d.copy_pick = '';
  save();
  if (view === 'today') refresh();
  if (off) toast('電波が無いので、スマホに置いてある絵から引きました');
}
function pickCopy(id) {
  Paper.day(S, todayKey).copy_pick = id;
  const s = session();
  if (s && s.day === todayKey) {
    const i = s.items.findIndex((it) => it.freeTitle === COPY_TITLE);
    s.copy = id;
    s.copy_from = i < 0 ? 0 : s.got[i]; // 前に選んでいた絵で描いた分は、この絵に数えない
  }
  save();
  closeViewer();
  if (view === 'today') refresh();
}
/** 練習の項目で模写する絵の id（練習を始めたときに選んでいたもの。終えたあとで選び直しても変わらない） */
const copyOf = (s, it) => (it.kind === 'free' && it.freeTitle === COPY_TITLE ? s.copy || '' : '');
function copyHtml(id) {
  const x = copyInfo(id);
  const flat = x.folder.replace(/\s/g, '');
  const point = COPY_POINTS.find((c) => c.names.some((n) => flat.includes(n)));
  return `<div class="card fig"><button class="copy-img" data-action="copy-zoom" data-id="${esc(id)}" aria-label="大きく見る"><img src="${esc(copySrc(id))}" alt="模写する絵"></button>
    <p class="muted center">押すと大きく見られます</p></div>
    ${point ? `<div class="card"><h3>この絵で見るところ</h3><p>${esc(point.points)}</p></div>` : ''}`;
}
/** 描いた分を記録に入れる。模写の絵を1分以上描いていたら、模写した絵として数える */
function record(s) {
  Paper.record(S, s);
  s.items.forEach((it, i) => {
    const id = copyOf(s, it);
    if (id && s.got[i] - (s.copy_from || 0) >= MIN) Drive.markCopied(S, id, copyInfo(id).name, s.day);
  });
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
  const copy = copyOf(s, it);
  const desc = copy ? it.desc.replace('模写する絵は、Drive アプリや本など、見やすいもので開く。', '') : it.desc;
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
      ${copy ? copyHtml(copy) : figHtml(id)}
      <div class="card"><h3>やること</h3><p>${esc(desc)}</p></div>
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
  S.session.copy = Paper.day(S, todayKey).copy_pick || '';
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
  record(s);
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
    record(s);
    save();
  }
}
/** 前の日に止めたままの練習は、前の日の分として終える（PC 版と同じ） */
function closeStale() {
  const s = session();
  if (!s || s.running || s.day === todayKey) return;
  Session.end(s);
  record(s);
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
function scanDay(at = new Date()) {
  const s = S.session;
  const key = Habit.dateKey(at);
  return s && s.day === Habit.addDaysKey(key, -1) && at.getHours() < 5 ? s.day : key;
}
/** アプリの中にあるのに一覧に無い紙を足す（スキャン中にアプリや画面が止められたとき）。描いた日は、撮った時刻（名前の数字）から */
function takeFound(files) {
  return files.flatMap((f) => {
    const ms = Number((/^(\d{13})_/.exec(f) || [])[1]);
    return Paper.addScans(S, [f], ms && ms <= Date.now() ? scanDay(new Date(ms)) : scanDay(), S.session);
  });
}
/** 画面が開いている間に、返事の相手がいないまま届いたスキャン */
async function lateScans() {
  if (!loaded || scanning) return;
  const added = takeFound(await PhoneBackend.scans());
  if (!added.length) return;
  save();
  if (!session()) show('papers');
  else toast('撮った紙を「紙」に入れました');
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
    const r = await PhoneBackend.scan();
    const added = Paper.addScans(S, r.files, scanDay(), S.session);
    if (added.length || r.lost || view === 'papers') show('papers');
    if (r.lost) toast(`${r.lost}枚をスマホに入れられませんでした（${r.why}）。空き容量を確かめて、もう一度撮ってください`);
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
    ${sending.length ? `<div class="card note"><p><b>Drive に入っていますか？</b></p><p class="muted">Drive アプリで見てから答えてください。電波が無いと、あとから入ります</p><p class="muted">${sending.map((x) => esc(Paper.nameOf(S, x))).join('<br>')}</p>
      <div class="two" style="margin-top:8px"><button data-action="sent" data-ok="0">まだ</button><button class="primary" data-action="sent" data-ok="1">入っている</button></div></div>` : ''}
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
  const files = list.map((x) => x.file);
  S.sending = [...S.sending, ...files]; // まだ答えていない前の分も残す
  saveNow();
  try {
    const r = await PhoneBackend.sendToDrive(list.map((x) => ({ file: x.file, name: Paper.nameOf(S, x) })));
    if (!r.drive) toast('Drive アプリが見つからないので、保存先を選ぶ画面を開きました');
  } catch (e) {
    S.sending = S.sending.filter((f) => !files.includes(f));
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

// ---------- 模写の絵を足す（スマホのファイル選び） ----------
function viewMine() {
  const items = Drive.mineItems(S);
  const has = D.email && Drive.roots(S, 'copy').length;
  return `<header><button class="small" data-action="mine-close">← 戻る</button></header><h1>模写する絵を足す</h1>
    <p>選んだ絵を縮めて、このアプリの中に写します。元の絵は変わりません。一度写せば、電波が無くても引けます。</p>
    ${adding ? `<div class="card note"><p>写しています… <span id="adding">${adding.n}</span>/${adding.all}枚</p><p class="muted">終わるまで、この画面を開いたままにしてください</p></div>` : `${addNote ? `<div class="card note"><p>${esc(addNote)}</p></div>` : ''}<button class="primary big" data-action="mine-add">絵を選ぶ</button>`}
    <details class="card" ${items.length ? '' : 'open'}><summary>Google ドライブの絵を選ぶには</summary><ol>
      <li>Drive アプリの右上の丸いアイコン →「別のアカウントを追加」で、模写用のアカウントを足す（1回だけ）</li>
      <li>「絵を選ぶ」を押し、左上の ≡ から、そのアカウントの「ドライブ」を開く</li>
      <li>模写のフォルダを開き、1枚目を長押しして、ほかの絵も押す。右上の ︙ に「すべて選択」があれば、まとめて選べる</li>
      <li>右上の「選択」か「開く」を押す</li></ol></details>
    ${items.length ? `<div class="card"><h3>足した絵（${items.length}枚）</h3><p class="muted">押すと大きく見られ、いらない絵は外せます</p>
      <div class="tiles">${items.slice(0, mineLimit).map((x) => `<button data-action="mine-open" data-id="${esc(x.path)}" aria-label="${esc(x.name)}"><img loading="lazy" src="${esc(PhoneBackend.mineSrc(x.path, true))}" alt="">${Study.copied(S.studies, x.path) ? '<span>模写した</span>' : ''}</button>`).join('')}</div>
      ${items.length > mineLimit ? `<button class="link" data-action="mine-more">もっと見る（あと${items.length - mineLimit}枚）</button>` : ''}</div>` : ''}
    <button class="link" style="width:100%" data-action="drive">${has ? 'Google ドライブの、読むフォルダを変える' : 'フォルダごと自動で読む（最初に1回、用意が要る）'}</button>`;
}
async function addMine() {
  if (adding) return;
  try {
    await takeMine(await PhoneBackend.minePick());
  } catch (e) {
    toast(`絵を選ぶ画面を開けませんでした：${e.message}`);
  }
}
/** 選んだ絵を写す。同じ絵は増えないので、途中で止まったら選び直せばよい */
async function takeMine(names) {
  if (adding || !names.length) return;
  adding = { n: 0, all: names.length };
  addNote = '';
  PhoneBackend.keepAwake(true).catch(() => {});
  if (view === 'mine' || view === 'today') refresh();
  const got = { new: 0, same: 0, bad: 0, miss: 0 };
  let next = 0;
  let run = 0; // 続けて失敗した数
  let why = '';
  const work = async () => {
    while (next < names.length && run < 3) {
      const i = next++;
      try {
        const id = await PhoneBackend.mineAdd(i);
        run = 0;
        if (!id) got.bad += 1;
        else if (S.mine[id]) got.same += 1;
        else {
          S.mine[id] = { name: names[i], at: Date.now() };
          got.new += 1;
          save();
        }
      } catch (e) {
        run += 1;
        got.miss += 1;
        why = e.message;
      }
      adding.n += 1;
      if ($('#adding')) $('#adding').textContent = adding.n;
    }
  };
  await Promise.all([work(), work(), work()]); // ドライブの絵は1枚ずつ届くので、3枚ずつ並べて待つ
  got.miss += names.length - next;
  PhoneBackend.mineEnd().catch(() => {});
  adding = null;
  tellNative(); // 画面を消さない設定を、練習に合わせて戻す
  addNote = [`${got.new}枚 足しました。`, got.same ? `${got.same}枚は、もう入っている絵でした。` : '', got.bad ? `${got.bad}枚は、絵として開けませんでした。` : '',
    got.miss ? `${got.miss}枚は写せませんでした（${why}）。もう一度同じ絵を選ぶと、残りだけ足せます。` : ''].join('');
  if (view === 'mine' || view === 'today') refresh();
  if (view !== 'mine') toast(addNote);
}
/** 候補から絵を外す */
function dropOffer(d, gone) {
  d.copy_offer = (d.copy_offer || []).filter((id) => !gone(id));
  if (d.copy_pick && gone(d.copy_pick)) d.copy_pick = '';
  if (S.session && S.session.copy && gone(S.session.copy)) S.session.copy = '';
}
async function dropMine(id) {
  try {
    await PhoneBackend.mineDrop(id);
  } catch (e) {
    toast(`外せませんでした：${e.message}`);
    return;
  }
  delete S.mine[id];
  dropOffer(Paper.day(S, todayKey), (x) => x === id);
  save();
  closeViewer();
  refresh();
}

// ---------- ドライブを読む ----------
/** 起動したとき：前に読んだ一覧を出し、古くなっていたら読み直す */
async function loadDrive() {
  const s = await PhoneBackend.driveStatus();
  D.email = s.email;
  D.kept = new Set(s.kept);
  Drive.syncMine(S, s.mine, Date.now());
  if (view === 'today' || view === 'drive') refresh();
  if (s.picked.length) takeMine(s.picked); // 選んでいる間にアプリが止められていた
  if (!D.email) return;
  if (view === 'drive' && !D.shared) readShared();
  await Promise.all(S.drive.roots.map(async (r) => take(r.id, await PhoneBackend.driveList(r.id, false))));
  if (view === 'today' || view === 'works') refresh();
  await readOld();
}
function take(id, r) {
  D.lists[id] = r.files;
  D.at[id] = r.at;
}
/** 作品は10分、模写のフォルダは1日たったら読み直す。電波が無ければ、前に読んだもののまま */
async function readOld() {
  if (!D.email) return;
  const old = S.drive.roots.filter((r) => Date.now() - (D.at[r.id] || 0) > (r.use === 'works' ? 10 : 24 * 60) * MIN);
  if (!old.length || !(await PhoneBackend.driveNet()).online) { fill(); return; }
  await readRoots(old);
}
async function readRoots(list) {
  if (D.reading || !list.length) return;
  D.reading = true;
  D.error = '';
  redrawDrive();
  for (const r of list) {
    try {
      take(r.id, await PhoneBackend.driveList(r.id, true));
    } catch (e) {
      D.error = `「${r.name}」：${e.message}`;
    }
  }
  D.reading = false;
  redrawDrive();
  fill();
}
/** ドライブの中身が出ている画面だけ描き直す */
function redrawDrive() {
  if (['today', 'works', 'drive'].includes(view) && !demo) refresh();
}
/** 模写の絵をスマホに置く → 置けたか（電波が無ければ失敗） */
async function keepOne(id) {
  if (onPhone(id)) return true;
  const ok = await PhoneBackend.driveKeep(id);
  (ok ? D.kept : D.bad).add(id);
  return ok;
}
/** 電波が無いとき用の絵を、スマホに置く。モバイル通信のときは、押したときだけ（force） */
async function fill(force = false) {
  if (D.fill || !D.email || !Drive.roots(S, 'copy').length) return;
  const { get, drop } = Drive.keepPlan(driveItems(), S, todayKey, [...D.kept]);
  if (!get.length && !drop.length) return;
  const net = await PhoneBackend.driveNet();
  if (D.fill || !net.online || (net.metered && !force)) return;
  D.fill = { n: 0, all: get.length };
  let miss = 0;
  for (const id of get) {
    try {
      await keepOne(id);
    } catch (_) {
      if (++miss >= 3) break; // 電波が切れたときなど。次に開いたときに続ける
    }
    D.fill.n += 1;
    if (view === 'drive') refresh();
  }
  // 新しい絵を置けた分だけ、いらなくなった絵を消す
  if (drop.length && miss < 3) {
    await PhoneBackend.driveDrop(drop).then(() => drop.forEach((id) => D.kept.delete(id))).catch(() => {});
  }
  D.fill = null;
  redrawDrive();
}

const useName = { works: '作品', copy: '模写' };
/** 共有されたフォルダと、その使い道 */
function folderList() {
  const used = Object.fromEntries(S.drive.roots.map((r) => [r.id, r]));
  const list = [...(D.shared || []), ...S.drive.roots.filter((r) => !(D.shared || []).some((f) => f.id === r.id))];
  const row = (f) => {
    const r = used[f.id];
    const n = D.lists[f.id] ? (r && r.use === 'works' ? Drive.works(D.lists[f.id]) : D.lists[f.id].filter(Drive.isImage)).length : 0;
    const gs = r && r.use === 'copy' ? Drive.groups(S, r, D.lists[f.id]) : [];
    return `<div class="card folder" data-id="${esc(f.id)}"><h3>${esc(f.name)}</h3><p class="muted">${esc(f.owner)}${r && D.at[f.id] ? `・${n}枚` : ''}</p>
      <div class="chips">${['works', 'copy', ''].map((u) => `<button data-action="use" data-use="${u}" class="${u === (r ? r.use : '') ? 'on' : ''}">${useName[u] || '使わない'}</button>`).join('')}</div>
      ${gs.length ? `<details><summary>くじに入れるフォルダ（${gs.filter((g) => g.on).length}/${gs.length}）</summary>${gs.map((g) => `<label class="toggle"><input type="checkbox" data-change="group" data-key="${esc(g.key)}" ${g.on ? 'checked' : ''}>${esc(g.name)} <span class="muted">${g.count}枚</span></label>`).join('')}</details>` : ''}</div>`;
  };
  return `<div class="row"><h2 style="margin:0">共有されたフォルダ</h2><button class="small" data-action="shared" ${D.reading ? 'disabled' : ''}>${D.reading ? '読んでいます…' : '読み込み直す'}</button></div>
    ${list.length ? list.map(row).join('') : `<p class="muted">${D.shared ? 'まだありません。共有してから「読み込み直す」を押してください（出るまで少しかかることがあります）' : D.reading ? '読んでいます…' : 'まだ読んでいません'}</p>`}`;
}
/** 起きたことの知らせ。Google Cloud の手順が抜けていたら、そこへ戻れるようにする */
const driveError = () => (D.error ? `<div class="card note"><p>${esc(D.error)}</p>${/有効になっていません/.test(D.error) ? '<button class="small" data-action="connect-to" data-step="api">有効にする手順を見る</button><p class="muted" style="margin-top:8px">有効にしたばかりなら、数分待ってからやり直してください</p>' : ''}</div>` : '');
function viewDrive() {
  if (S.connect) return viewConnect();
  const head = '<header><button class="small" data-action="drive-close">← 戻る</button></header><h1>Google ドライブとつなぐ</h1>';
  if (!D.email) {
    return `${head}
      <div class="card"><h3>つなぐとできること</h3><ul><li>「作品」で、ドライブにある自分の絵を見る</li><li>模写の絵を、フォルダからまるごと自動で引く</li></ul>
        <p class="muted" style="margin-top:8px">つながなくても、練習・スキャン・Drive への保存はできます。模写の絵も「絵を選ぶ」で足せます。</p></div>
      <div class="card"><h3>進め方</h3><p>することを1つずつ出します。入れる名前も決めてあるので、コピーして貼るだけです。お金はかかりません。途中でやめても、続きから始められます。</p></div>
      <button class="primary big" data-action="connect" data-pc="">このスマホだけで進める</button>
      <p class="muted center">鍵のファイルを移さなくて済みます</p>
      <button class="big" data-action="connect" data-pc="1">PC も使って進める</button>
      <p class="muted center">大きな画面で操作できます。鍵のファイルを、USB ケーブルでスマホに移します</p>`;
  }
  const copy = Drive.roots(S, 'copy').length;
  return `${head}${driveError()}
    ${folderList()}
    ${copy ? `<div class="card"><h3>電波が無いとき用の模写の絵</h3><p>${D.fill ? `スマホに置いています… ${D.fill.n}/${D.fill.all}枚` : `スマホに${D.kept.size}枚 置いてあります（${Drive.KEEP}枚まで）`}</p>
      <p class="muted">Wi-Fi のときに、まだ模写していない絵から少しずつ置きます。ギャラリーには出ません</p>
      ${D.fill ? '' : '<button class="link" data-action="fill">モバイル通信でも今すぐ置く</button>'}</div>` : ''}
    <div class="card"><h3>フォルダを足す</h3><p>読ませたいフォルダを、このアドレスに「閲覧者」で共有します。</p>
      <p class="file">${esc(D.email)}</p><div class="two" style="margin-top:8px"><button class="small" data-action="email-copy">アドレスをコピー</button><button class="small" data-action="connect-to" data-step="copy">手順を見る</button></div></div>
    <button class="link danger" style="width:100%" data-action="forget">つなぐのをやめる</button>`;
}

// ---------- ドライブとつなぐ手順（1つずつ） ----------
const strong = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
function viewConnect() {
  const { list, i, step } = Connect.at(S.connect, !!D.email);
  const { pc } = S.connect;
  const line = (d) => {
    if (typeof d === 'string') return `<li>${strong(d)}</li>`;
    const text = d.copy === 'email' ? D.email : d.copy;
    const url = d.open && d.open.replace('https://', '');
    return `<li>${strong(d.text)}
      ${text ? `<span class="give"><b class="file">${esc(text)}</b>${pc && d.copy !== 'email' ? '' : `<button class="small" data-action="give" data-text="${esc(text)}">コピー</button>`}</span>` : ''}
      ${d.open ? (pc ? `<span class="give"><b class="file">${esc(url)}</b></span><span class="muted">PC のブラウザの、上のアドレス欄に入れます</span>` : `<button class="small open" data-action="url" data-url="${esc(d.open)}">ページを開く</button>`) : ''}</li>`;
  };
  const names = (D.shared || []).map((f) => f.name);
  const key = step.id === 'key';
  const last = i === list.length - 1;
  return `<header><button class="small" data-action="drive-close">← 閉じる</button><span class="pill">手順 ${i + 1} / ${list.length}</span></header>
    <div class="walked" role="img" aria-label="${list.length}のうち${i + 1}番目"><i style="width:${((i + 1) / list.length) * 100}%"></i></div>
    <h1>${esc(step.title)}</h1>${driveError()}
    <div class="card"><ol class="todo">${step.do.map(line).join('')}</ol></div>
    ${key ? (D.email ? `<div class="card good"><p><b>つながりました</b></p><p class="muted">${esc(D.email)}</p></div>` : '') + `<button class="${D.email ? 'link' : 'primary big'}" style="width:100%" data-action="drive-key" ${D.reading ? 'disabled' : ''}>${D.reading ? '確かめています…' : D.email ? '鍵のファイルを選び直す' : '鍵のファイルを選ぶ'}</button>` : ''}
    ${step.drive ? `<button class="big" data-action="drive-app">Drive アプリを開く</button>
      <button class="big" data-action="shared" ${D.reading ? 'disabled' : ''}>${D.reading ? '確かめています…' : '共有できたか確かめる'}</button>
      ${D.shared && !D.reading && !D.error ? `<div class="card ${names.length ? 'good' : 'note'}"><p>${names.length ? `<b>共有されています：</b>${names.map(esc).join('、')}` : 'まだ共有されたフォルダがありません。共有したばかりなら、1分ほど待ってから確かめてください'}</p></div>` : ''}` : ''}
    ${step.folders ? folderList() : ''}
    <p class="said"><b>できたしるし：</b>${esc(step.done)}</p>
    <details class="card"><summary>うまくいかないとき</summary><dl>${step.help.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('')}</dl></details>
    <div class="two">${i ? '<button data-action="connect-move" data-n="-1">前へ</button>' : '<button data-action="connect-stop">進め方を選び直す</button>'}
      <button class="${key && !D.email ? '' : 'primary'}" data-action="connect-move" data-n="1" ${key && !D.email ? 'disabled' : ''}>${last ? '終わる' : 'できた。次へ'}</button></div>
    ${i ? '' : '<p class="muted center">前に途中まで作ったものがあれば、名前が違っていても使えます。できている手順は「次へ」で飛ばしてください</p>'}`;
}
function goConnect(step, pc = !!(S.connect && S.connect.pc)) {
  S.connect = step ? { step, pc, at: Date.now() } : null;
  D.error = '';
  saveNow(); // ページを開いている間に、アプリが止められることがある
  show('drive');
}
/** わけを画面に出しながら、時間のかかることをする */
async function busyDrive(work) {
  if (D.reading) return;
  D.reading = true;
  D.error = '';
  if (view === 'drive') refresh();
  try {
    await work();
  } catch (e) {
    D.error = e.message;
  }
  D.reading = false;
  if (view === 'drive') refresh();
}
const readShared = () => busyDrive(async () => {
  D.shared = await PhoneBackend.driveShared();
  // 名前が変わっていたら合わせる
  for (const r of S.drive.roots) Object.assign(r, D.shared.find((f) => f.id === r.id) || {});
  save();
});
async function pickKey() {
  await busyDrive(async () => { D.email = await PhoneBackend.driveKey() || D.email; });
  if (D.email) await readShared();
}
function openDrive() {
  if (view !== 'drive') driveFrom = view;
  if (S.connect) { S.connect.at = Date.now(); save(); }
  show('drive');
  if (D.email && !D.shared) readShared();
}
let driveFrom = 'today';
function setUse(id, use) {
  if (D.reading) { toast('読み終わるまで、少し待ってください'); return; }
  const f = (D.shared || []).find((x) => x.id === id) || S.drive.roots.find((x) => x.id === id);
  // 作品のフォルダは1つだけ
  S.drive.roots = S.drive.roots.filter((r) => r.id !== id && !(use === 'works' && r.use === 'works'));
  if (use) S.drive.roots.push({ id, name: f.name, owner: f.owner, use });
  save();
  refresh();
  if (use && !D.at[id]) readRoots(S.drive.roots.filter((r) => r.id === id));
  else fill();
}
async function forgetDrive() {
  closeSheet();
  await PhoneBackend.driveForget().catch((e) => toast(e.message));
  Object.assign(D, { email: '', lists: {}, at: {}, kept: new Set(), bad: new Set(), shared: null, error: '' });
  S.drive = { roots: [], off: [] };
  S.connect = null;
  for (const d of Object.values(S.days)) if (d.copy_offer) dropOffer(d, (id) => !S.mine[id]);
  saveNow();
  refresh();
}

// ---------- 作品 ----------
const isPsd = (name) => /\.psd$/i.test(name);
function worksList() {
  const [r] = Drive.roots(S, 'works');
  const all = r ? Drive.works(D.lists[r.id]) : [];
  return { r, all, list: all.filter((x) => D.media === 'all' || !!x.paper === (D.media === 'paper')) };
}
function viewWorks() {
  const { r, all, list } = worksList();
  if (!D.email || !r) {
    return `<header><h1>作品</h1></header><div class="card"><p>Google ドライブの作品フォルダを共有すると、スキャンした紙と、PC で描いた絵がここに並びます。</p></div>
      ${PhoneBackend.isApp ? `<button class="primary big" data-action="drive">${S.connect ? '続きからつなぐ' : D.email ? '作品のフォルダを選ぶ' : 'Google ドライブとつなぐ'}</button>` : ''}`;
  }
  const label = (x) => (x.kind ? ART_KINDS.find((k) => k.id === x.kind).label.replace('Drawabox', '') : x.name);
  return `<header><h1>作品</h1><span class="chips media">${[['all', 'すべて'], ['paper', '紙'], ['pc', 'SAI2など']].map(([k, t]) => `<button data-action="media" data-media="${k}" class="${k === D.media ? 'on' : ''}">${t}</button>`).join('')}</span></header>
    ${D.error ? `<div class="card note"><p>${esc(D.error)}</p></div>` : ''}
    <div class="card row"><span>Drive の「${esc(r.name)}」<br><span class="muted">${D.reading ? '読んでいます…' : D.at[r.id] ? `最後に読んだ：${Habit.dateKey(new Date(D.at[r.id])) === todayKey ? '' : `${jpDate(Habit.dateKey(new Date(D.at[r.id])))} `}${clock(D.at[r.id])}` : 'まだ読んでいません'}</span></span><button class="small" data-action="reread" ${D.reading ? 'disabled' : ''}>読み込み直す</button></div>
    ${Drive.byDate(list.slice(0, D.limit)).map((g) => `<section><h2>${g.date.slice(0, 4) === todayKey.slice(0, 4) ? '' : `${g.date.slice(0, 4)}年`}${jpDate(g.date)}</h2><div class="works">${g.items.map((x) => `<button data-action="work" data-id="${esc(x.id)}"><span class="pic"><img loading="lazy" src="${esc(PhoneBackend.driveSrc('small', x.id, isPsd(x.name)))}" alt=""></span><span class="cap"><span>${esc(label(x))}</span>${x.paper ? '<span class="pill warm">紙</span>' : ''}</span></button>`).join('')}</div></section>`).join('')}
    ${list.length > D.limit ? `<button class="big" data-action="more">もっと見る（あと${list.length - D.limit}枚）</button>` : ''}
    ${list.length ? '' : `<p class="muted center">${D.reading ? '読んでいます…' : all.length ? 'ここに出す絵がありません' : 'フォルダに絵がまだありません'}</p>`}
    <button class="link" style="width:100%" data-action="drive">読むフォルダを変える</button>`;
}

// ---------- 大きく見る ----------
function openViewer(src, title, button = '') {
  $('#viewer').innerHTML = `<div class="stage" data-action="zoom"><img src="${esc(src)}" alt=""></div>
    <div class="viewer-bar"><p>${title}</p><div class="two">${button}<button data-action="viewer-close">閉じる</button></div></div>`;
  $('#viewer').hidden = false;
}
function closeViewer() { $('#viewer').hidden = true; $('#viewer').innerHTML = ''; }
/** 押したところを中心に大きくする・戻す（大きいときは、なぞって動かす） */
function zoom(ev) {
  const st = $('#viewer .stage');
  const img = st.querySelector('img');
  if (st.classList.contains('noimg')) return;
  const b = img.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (ev.clientX - b.left) / b.width));
  const y = Math.min(1, Math.max(0, (ev.clientY - b.top) / b.height));
  if (st.classList.toggle('zoomed')) {
    img.style.width = `${b.width * 2.5}px`;
    st.scrollLeft = x * img.offsetWidth - st.clientWidth / 2;
    st.scrollTop = y * img.offsetHeight - st.clientHeight / 2;
  } else img.style.width = '';
}

// ---------- レッスン ----------
function viewLessons() {
  const done = Paper.doneIds(S, ALL_EX);
  const t = task();
  return `<header><h1>レッスン</h1></header>
    <p class="muted">今の課題より前は、終えたものとしてウォームアップに出ます。${S.pc ? `PC 版で描いた分は、${stamp(S.pc.at)} のものです` : 'PC 版の進み具合も読めます'} <button class="link" data-action="link">${S.pc ? '読み込み直す' : 'PC 版から読む'}</button></p>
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

// ---------- 記録の控え・PC 版とつなぐ ----------
const stamp = (ms) => `${jpDate(Habit.dateKey(new Date(ms)))}${clock(ms)}`;
const hours = (sec) => (sec >= 3600 ? `${Math.floor(sec / 3600)}時間` : '') + `${Math.floor(sec % 3600 / 60)}分`;
/** 画面に出すわけ（{ pc, backup }）。押したあとの結果を、そのカードに出す */
let linkNote = {};
let linkFrom = 'today';
function viewLink() {
  const note = (k) => (linkNote[k] ? `<p class="said">${esc(linkNote[k])}</p>` : '');
  const behind = Sync.ahead(S, ALL_EX) < 0;
  const sum = Backup.summary(S.days);
  const off = PhoneBackend.isApp ? '' : 'disabled';
  return `<header><button class="small" data-action="link-close">← 戻る</button></header><h1>記録の控え・PC 版とつなぐ</h1>
    <div class="card stack"><h2>PC 版の進み具合を読む</h2>
      ${S.pc ? `<p>${stamp(S.pc.at)} の進み具合を読んであります。${S.pc.task ? `<br><span class="muted">PC 版の今の課題：${esc(EX[S.pc.task].name)}</span>` : '<br><span class="muted">PC 版では、全部の課題を終えています</span>'}</p>
        ${behind ? `<p class="muted">スマホの今の課題（${esc(task().name)}）のほうが先へ進んでいるので、そのままにしてあります。<button class="link" data-action="task" data-id="${esc(S.pc.task)}">PC 版に合わせる</button></p>` : ''}`
    : `<p>今の課題・終えた演習・週の目標が、PC 版と同じになります。</p>
        <ol><li>PC 版の設定で「スマホ版でも練習する」をオンにする。作品フォルダに「${Sync.FILE}」ができる</li><li>下のボタンを押し、ドライブの作品フォルダから、そのファイルを選ぶ</li></ol>`}
      ${note('pc')}
      <button class="${S.pc ? '' : 'primary '}big" data-action="pc-read" ${off}>${S.pc ? '読み込み直す' : 'ファイルを選ぶ'}</button>
      ${S.pc ? `<button class="link" data-action="pc-pick" ${off}>ファイルを選び直す</button>` : ''}
      <p class="muted">紙で描いた日と時間は、スキャンを作品フォルダに保存すると、PC 版の記録に入ります。</p></div>
    <div class="card stack"><h2>記録の控え</h2>
      <p>今の記録：練習した日 ${sum.days}日・${hours(sum.sec)}<br><span class="muted">${S.backup ? `最後の控え：${stamp(S.backup.at)}` : 'まだ控えを取っていません'}</span></p>
      ${note('backup')}
      <button class="${S.pc ? 'primary ' : ''}big" data-action="backup" ${off}>控えを保存する</button>
      <button class="big" data-action="restore" ${off}>控えを読み戻す</button>
      <p class="muted">入るもの：練習した日と時間・今の課題・模写した回数。スキャンした紙・足した絵・ドライブとのつなぎは入りません。足した絵は、同じ絵を選び直せば、模写した回数がつながります。</p></div>`;
}
/** 1つずつ動かす（続けて押されても、ファイル選びを2回開かない） */
let linking = false;
async function busyLink(k, work) {
  if (linking) return;
  linking = true;
  linkNote = {};
  try {
    linkNote[k] = await work() || '';
  } catch (e) {
    linkNote[k] = e.message;
  }
  linking = false;
  if (view === 'link') refresh();
}
/** 読んだ PC 版の進み具合を記録に入れる → 知らせる言葉 */
function takePc(text) {
  const moved = Sync.takeNote(S, Sync.readNote(text, ALL_EX), ALL_EX);
  saveNow();
  return `読み込みました。${moved ? `今の課題を「${task().name}」にしました。` : ''}`;
}
async function pickPc() {
  const text = await PhoneBackend.openText();
  if (!text) return '';
  const said = takePc(text);
  return (await PhoneBackend.pcKeep()) ? `${said}次からは、開いたときに自動で読みます。` : `${said}このファイルの場所は覚えておけないので、次も選んでください。`;
}
async function readPc() {
  let text = '';
  if (S.pc) {
    try {
      text = await PhoneBackend.pcRead();
    } catch (e) {
      return `前に選んだファイルを読めませんでした。電波を確かめるか、「ファイルを選び直す」を押してください（${e.message}）`;
    }
  }
  return text ? takePc(text) : pickPc();
}
/** 開いたとき：前に選んだファイルが新しくなっていたら読む。読めなければ、前に読んだもののまま */
async function freshPc() {
  if (!S.pc || linking || session()) return;
  const text = await PhoneBackend.pcRead();
  if (!text || linking || session()) return;
  const note = Sync.readNote(text, ALL_EX);
  if (note.at <= S.pc.at) return;
  const moved = Sync.takeNote(S, note, ALL_EX);
  save();
  if (['today', 'lessons', 'link'].includes(view) && !demo) refresh();
  if (moved) toast(`PC 版の進み具合に合わせて、今の課題を「${task().name}」にしました`);
}
async function saveBackup() {
  if (S.session) record(S.session);
  const now = Date.now();
  if (!(await PhoneBackend.saveText(Backup.fileName(todayKey), Backup.make(S, ALL_EX, now)))) return '';
  S.backup = { at: now, day: Habit.dateKey(new Date(now)) };
  saveNow();
  return '控えを保存しました。';
}
/** 読み戻す控え（確かめている間） */
let restoring = null;
async function pickBackup() {
  const text = await PhoneBackend.openText();
  if (!text) return '';
  restoring = Backup.read(text, ALL_EX, (pc) => Sync.cleanNote(pc, ALL_EX));
  const b = Backup.summary(restoring.days);
  const now = Backup.summary(S.days);
  sheet(`<h2 style="margin:0">この控えを読み戻しますか？</h2>
    <p>${stamp(restoring.at)} の控え：練習した日 ${b.days}日・${hours(b.sec)}<br>今の記録：練習した日 ${now.days}日・${hours(now.sec)}</p>
    <p class="muted">今の記録は消えません。同じ日の記録が両方にあるときは、時間の多いほうを残します。</p>
    <div class="two"><button data-action="sheet-close">やめる</button><button class="primary" data-action="restore-ok">読み戻す</button></div>`);
  return '';
}
function restore() {
  closeSheet();
  Backup.merge(S, restoring, ALL_EX);
  restoring = null;
  saveNow();
  const sum = Backup.summary(S.days);
  linkNote = { backup: `読み戻しました。練習した日は、合わせて ${sum.days}日・${hours(sum.sec)}です。` };
  refresh();
}

// ---------- 画面の切り替え ----------
const VIEWS = { link: viewLink, today: viewToday, practice: viewPractice, papers: viewPapers, works: viewWorks, drive: viewDrive, mine: viewMine, lessons: viewLessons, learn: viewLearn };
function render() {
  if (demo) { demo.destroy(); demo = null; }
  $('#view').innerHTML = VIEWS[view]();
  document.body.classList.toggle('no-tabs', ['practice', 'learn', 'drive', 'mine', 'link'].includes(view));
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
/** 描き直しても、見ていた位置と、開いていたフォルダを変えない */
function refresh() {
  const y = $('#view').scrollTop;
  const open = [...document.querySelectorAll('.folder details[open]')].map((x) => x.closest('.folder').dataset.id);
  render();
  document.querySelectorAll('.folder details').forEach((x) => { x.open = open.includes(x.closest('.folder').dataset.id); });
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
  if (!loaded) { PhoneBackend.leave().catch(() => {}); return; }
  if (away) return;
  if (!$('#sheet').hidden) closeSheet();
  else if (!$('#viewer').hidden) closeViewer();
  else if (view === 'drive') show(driveFrom);
  else if (view === 'learn') show(learnFrom);
  else if (view === 'mine') show('today');
  else if (view === 'link') show(linkFrom);
  else if (view === 'practice' && session() && session().running) act.pause();
  else if (view === 'today' || (view === 'practice' && session())) PhoneBackend.leave().catch(() => {});
  else show('today');
}

const scanOf = (el) => S.scans.find((x) => x.file === el.closest('[data-file]').dataset.file);
/** 押したときの動き（data-action の名前） */
const act = {
  tab: (d) => {
    show(d.tab);
    if (d.tab === 'works') readOld().catch(() => {});
  },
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
  draw: () => draw(),
  'copy-open': (d) => {
    const x = copyInfo(d.id);
    openViewer(copySrc(d.id), `${esc(x.name)}<br><span class="muted">${esc(x.folder)}</span>`, `<button class="primary" data-action="copy-pick" data-id="${esc(d.id)}">この絵を描く</button>`);
  },
  'copy-zoom': (d) => openViewer(copySrc(d.id), esc(copyInfo(d.id).name)),
  'copy-pick': (d) => pickCopy(d.id),
  'copy-none': () => pickCopy(''),
  mine: () => { addNote = ''; mineLimit = 30; show('mine'); },
  'mine-close': () => show('today'),
  'mine-add': () => addMine(),
  'mine-more': () => { mineLimit += 30; refresh(); },
  'mine-open': (d) => openViewer(copySrc(d.id), esc(copyInfo(d.id).name), `<button data-action="mine-drop" data-id="${esc(d.id)}">この絵を外す</button>`),
  'mine-drop': (d) => dropMine(d.id),
  link: () => { linkFrom = view; linkNote = {}; show('link'); },
  'link-close': () => show(linkFrom),
  'pc-read': () => busyLink('pc', readPc),
  'pc-pick': () => busyLink('pc', pickPc),
  backup: () => busyLink('backup', saveBackup),
  restore: () => busyLink('backup', pickBackup),
  'restore-ok': () => restore(),
  zoom: (d, el, ev) => zoom(ev),
  'viewer-close': () => closeViewer(),
  media: (d) => { D.media = d.media; D.limit = 40; refresh(); },
  more: () => { D.limit += 40; refresh(); },
  work: (d) => {
    const x = worksList().all.find((w) => w.id === d.id);
    openViewer(PhoneBackend.driveSrc('big', x.id, isPsd(x.name)), `${jpDate(x.date)}${x.paper && x.paper.min ? `　この日は紙で${x.paper.min}分` : ''}<br><span class="muted">${esc(x.name)}</span>`);
  },
  reread: () => readRoots(Drive.roots(S, 'works')),
  drive: () => openDrive(),
  'drive-close': () => show(driveFrom),
  'drive-key': () => pickKey(),
  connect: (d) => goConnect('account', !!d.pc),
  'connect-to': (d) => goConnect(d.step),
  'connect-move': (d) => goConnect(Connect.move(S.connect, Number(d.n), !!D.email)),
  'connect-stop': () => goConnect(''),
  'drive-app': () => PhoneBackend.openDrive().catch((e) => toast(e.message)),
  give: (d) => PhoneBackend.copyText(d.text).then(() => toast('コピーしました'), (e) => toast(e.message)),
  'email-copy': () => PhoneBackend.copyText(D.email).then(() => toast('コピーしました'), (e) => toast(e.message)),
  shared: () => readShared().then(() => readRoots(S.drive.roots)),
  use: (d, el) => setUse(el.closest('.folder').dataset.id, d.use),
  fill: () => fill(true).then(() => { if (!D.fill) toast('スマホに置き終わりました'); }),
  forget: () => sheet(`<h2 style="margin:0">つなぐのをやめますか？</h2><p>このスマホの中の鍵と、フォルダから読んだ模写の絵の写しを消します。自分で足した絵、ドライブの絵、練習の記録は消えません。</p>
    <div class="two"><button data-action="sheet-close">戻る</button><button class="primary" data-action="forget-ok">やめる</button></div>`),
  'forget-ok': () => forgetDrive(),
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
  if (!loaded) return;
  const el = ev.target.closest('[data-action]');
  if (el && act[el.dataset.action]) act[el.dataset.action](el.dataset, el, ev);
});
document.addEventListener('change', (ev) => {
  if (!loaded) return;
  const el = ev.target;
  const kind = el.dataset.change;
  if (kind === 'free') { freeOnly = el.checked; refresh(); }
  else if (kind === 'sound') { S.settings.sound = el.checked; save(); }
  else if (kind === 'quiz') answerQuiz(el);
  else if (kind === 'group') {
    S.drive.off = S.drive.off.filter((k) => k !== el.dataset.key);
    if (!el.checked) S.drive.off.push(el.dataset.key);
    save();
    const box = el.closest('details');
    const boxes = [...box.querySelectorAll('input')];
    box.querySelector('summary').textContent = `くじに入れるフォルダ（${boxes.filter((b) => b.checked).length}/${boxes.length}）`;
  }
  else if (kind === 'day') {
    if (el.value && el.value <= todayKey) { Paper.moveScan(S, scanOf(el), el.value); save(); }
    refresh();
  }
});
// 読めなかった絵（電波が無い・見本が無い）
document.addEventListener('error', (ev) => {
  if (ev.target.tagName === 'IMG') ev.target.parentElement.classList.add('noimg');
}, true);
document.addEventListener('visibilitychange', () => {
  if (!loaded) return;
  step({ quiet: !document.hidden });
  if (document.hidden) {
    if (S.session) record(S.session);
    saveNow();
  } else {
    loop();
    freshPc().catch(() => {});
    lateScans().catch(() => {});
  }
});

// ---------- 起動 ----------
async function load() {
  const text = await PhoneBackend.load();
  if (!text) return S;
  let d = null;
  try { d = JSON.parse(text); } catch (_) { /* 下で断る */ }
  if (!d || typeof d !== 'object' || !d.days) throw Object.assign(new Error('記録のファイルが壊れています'), { broken: true });
  return { ...S, ...d, settings: { ...S.settings, ...d.settings } };
}
/** 記録を読めなかったとき。読み直すか、壊れたファイルをよけて始める（よけたファイルは残す。控えがあれば、そのあと読み戻せる） */
function cannotLoad(e) {
  $('#view').innerHTML = `<div class="card stack"><h2 style="margin:0">記録を読めませんでした</h2><p>${esc(e.message)}</p>
    <button class="primary big" id="load-again">もう一度読む</button>
    ${e.broken ? '<p class="muted">何度読んでも直らないときは、壊れた記録を別の名前で残して、新しく始められます。控えがあれば、そのあと「控えを読み戻す」で戻せます。</p><button class="big" id="load-aside">壊れた記録をよけて始める</button>' : ''}</div>`;
  $('#load-again').onclick = () => location.reload();
  if (e.broken) $('#load-aside').onclick = () => PhoneBackend.setAside().then(() => location.reload(), (x) => toast(x.message));
}
(async () => {
  PhoneBackend.on('back', back);
  PhoneBackend.on('scanned', () => lateScans().catch(() => {}));
  PhoneBackend.on('insets', (m) => { for (const k of ['top', 'bottom', 'left', 'right']) document.documentElement.style.setProperty(`--${k}`, `${m[k]}px`); });
  await PhoneBackend.ready();
  try {
    S = await load();
  } catch (e) {
    cannotLoad(e);
    return;
  }
  loaded = true;
  closeStale();
  if (PhoneBackend.isApp) {
    // スキャン中にアプリが止められていたら、撮った紙がここで見つかる
    const files = await PhoneBackend.scans();
    const found = takeFound(files);
    S.scans = S.scans.filter((x) => files.includes(x.file));
    S.sending = S.sending.filter((f) => files.includes(f));
    const old = Paper.expired(S, todayKey).map((x) => x.file);
    if (old.length) dropScans(old);
    view = found.length || S.sending.length ? 'papers' : session() ? 'practice' : Connect.canResume(S.connect, Date.now()) ? 'drive' : 'today';
  } else if (session()) view = 'practice';
  render();
  loop();
  tellNative();
  setInterval(loop, 250);
  loadDrive().catch(() => {});
  freshPc().catch(() => {});
})();
