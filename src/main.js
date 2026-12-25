'use strict';

// ---------- 小さな道具 ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseKey(k) {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(d, n) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}
function jpDate(k) {
  const d = parseKey(k);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WEEKDAYS[d.getDay()]}）`;
}
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------- 記録（Rust 側の AppState と同じ形） ----------
const defaultState = () => ({
  version: 1,
  settings: {
    watch_dir: null, warmup_min: 5, drill_min: 10, free_min: 15, sound: true, auto_advance: true, always_on_top: false,
    weekly_target: 5, min_minutes: 2,
    reminder_on: false, reminder_time: '21:00', reminder_cue: '',
    sai2_exe: null, canvas_template: null, session_mini: false,
    canvas_auto: true, canvas_size: 'a4l', canvas_dir: null, auto_save: true, canvas_per_item: true,
    copy_dir: null, copy_group: '', copy_dirs: [], copy_sel: [],
    fixed_seeded: false,
    plan_min: 30,
    progress_migrated: false,
    phone_note: false,
  },
  completed: [],
  box_count: 0,
  days: {},
  artworks: {},
  studies: {},
  mistakes: [],
  ink_checks: {},
  fixed_themes: [],
  head_drills: [],
  figure_drills: [],
  ex_progress: {},
  piece_templates: [],
  pieces: [],
});

function normalize(s) {
  const d = defaultState();
  s = s || {};
  const out = {
    ...d, ...s,
    settings: { ...d.settings, ...(s.settings || {}) },
    completed: Array.isArray(s.completed) ? s.completed : [],
    days: s.days || {},
    artworks: s.artworks || {},
    studies: s.studies && typeof s.studies === 'object' && !Array.isArray(s.studies) ? s.studies : {},
    mistakes: Array.isArray(s.mistakes) ? s.mistakes : [],
    ink_checks: s.ink_checks && typeof s.ink_checks === 'object' && !Array.isArray(s.ink_checks) ? s.ink_checks : {},
    fixed_themes: Array.isArray(s.fixed_themes) ? s.fixed_themes : [],
    head_drills: Array.isArray(s.head_drills) ? s.head_drills : [],
    figure_drills: Array.isArray(s.figure_drills) ? s.figure_drills : [],
    ex_progress: s.ex_progress && typeof s.ex_progress === 'object' && !Array.isArray(s.ex_progress) ? s.ex_progress : {},
    piece_templates: Pieces.cleanTemplates(s.piece_templates),
    pieces: Pieces.cleanPieces(s.pieces),
  };
  // 前の版で手で付けた完了・箱の数を、進み具合に移す（1回だけ）。完了の一覧は進み具合から作り直す
  Progress.migrate(out);
  out.completed = Progress.completedIds(out, ALL_EX);
  out.box_count = Progress.countOf(out, 'c250-boxes');
  // 模写用フォルダ：前の1つだけの設定（copy_dir・copy_group）を、いくつでもの形に移す
  const cf = Study.copyFolders(out.settings);
  out.settings.copy_dirs = cf.dirs;
  out.settings.copy_sel = cf.sel;
  out.settings.copy_dir = null;
  out.settings.copy_group = '';
  // 定点観測の最初のお題は1回だけ用意する（全部やめたり消したりしても、また足さない）
  if (!out.settings.fixed_seeded) {
    if (!out.fixed_themes.length) out.fixed_themes = Fixed.seed(dateKey());
    out.settings.fixed_seeded = true;
  }
  return out;
}

let S = defaultState();
let todayKey = dateKey();
/** 記録を読めなかったときは、空の記録で上書きしないよう保存を止める */
let loadFailed = false;

/** その日の記録（無ければ作る） */
function dayRecord(key) {
  if (!S.days[key]) {
    S.days[key] = {
      checks: { warmup: false, drill: false, free: false, memo: false }, memo: '', warmup_picks: [], sessions: 0,
      gestures: 0, heads: 0, figures: 0, ok: false, draw_sec: 0, rest: false, quiet: false, mood_before: 0, mood_after: 0, next: '',
      copy_offer: [], copy_rerolls: 0, copy_pick: '', drill_counts: {}, drill_sec: {}, drill_snap: {}, warm_counts: {},
      paper: { n: 0, min: 0, kinds: [] },
    };
  }
  return S.days[key];
}
const today = () => dayRecord(todayKey);

let saveTimer = null;
let dirty = false;
/** 保存は1つずつ順に行う（前の保存が終わる前に次を始めない）。終了前はこれを待つ */
let saving = Promise.resolve();
function writeNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!dirty || loadFailed) return saving;
  dirty = false;
  saving = saving.then(() => Backend.save(S)).catch((e) => {
    dirty = true;
    toast('保存できませんでした：' + e);
  });
  // スマホ用の進み具合は、記録の保存を待たせない（作品フォルダがドライブの中だと、遅いことがある）
  saving.then(() => { noting = writePhoneNote().catch(() => {}); });
  return saving;
}
let noting = Promise.resolve();
/** 終える前に、保存と、スマホ用の進み具合を待つ（フォルダが遅いときは2秒まで） */
async function writeAll() {
  await writeNow();
  await Promise.race([noting, new Promise((r) => { setTimeout(r, 2000); })]);
}
function save(immediate = false) {
  if (loadFailed) return;
  dirty = true;
  clearTimeout(saveTimer);
  if (immediate) writeNow();
  else saveTimer = setTimeout(writeNow, 300);
}

// ---------- レッスン ----------
const ALL_EX = CURRICULUM.flatMap((l) => l.exercises.map((e) => ({ ...e, lesson: l })));
const EX = Object.fromEntries(ALL_EX.map((e) => [e.id, e]));
const isDone = (id) => S.completed.includes(id);

/**
 * 進み具合（progress.js）から、完了した演習の一覧と箱の数を作り直して保存する。
 * 新しく完了した演習があれば知らせ、メニューを次の演習にする。quiet … 画面の描き直しを最小限にする（タイマーの途中）
 */
function progressChanged({ quiet = false } = {}) {
  const before = new Set(S.completed);
  S.completed = Progress.completedIds(S, ALL_EX);
  S.box_count = Progress.countOf(S, 'c250-boxes');
  const added = S.completed.filter((id) => !before.has(id));
  Progress.markDone(S, added, todayKey);
  save();
  if (added.length) {
    toast(`「${added.map((id) => EX[id].name).join('」「')}」が目安に届いたので、完了にしました。次の時間から、次の演習がメニューに出ます`);
    if (timerIdle()) resetTimer();
  }
  renderExProgress();
  if ($('#page-lessons').classList.contains('active') && (!quiet || added.length)) renderLessons();
  if (added.length && timerIdle()) renderToday();
}
function lessonDone(l) {
  // 演習がすべて任意のレッスン（25テクスチャ）は、全部にチェックが付いたときだけ完了
  const required = l.exercises.filter((e) => !e.optional);
  return (required.length ? required : l.exercises).every((e) => isDone(e.id));
}
function lessonStarted(l) {
  return l.exercises.some((e) => isDone(e.id) || Progress.ratio(S, e) > 0 || learned(e.id));
}
function currentLesson() {
  return CURRICULUM.find((l) => !l.optional && !lessonDone(l)) || null;
}
function currentExercise() {
  const l = currentLesson();
  return l ? l.exercises.find((e) => !e.optional && !isDone(e.id)) : null;
}
/** その演習の要点を、もう学んだか */
const learned = (id) => !!(S.ex_progress[id] && (S.ex_progress[id].learned || S.ex_progress[id].legacy));

/** 自由描きのおすすめ。頭・人体の組み立ては、その土台のレッスン（箱・ソーセージ型）を終えるまでは出さない */
function freePlanToday(dow = new Date().getDay()) {
  const plan = FREE_PLAN[dow];
  const done = (lid) => lessonDone(CURRICULUM.find((l) => l.id === lid));
  if (plan.needs && !done(plan.needs)) return FREE_BASIC;
  return plan;
}

// ---------- ウォームアップくじ ----------
function warmupCandidates() {
  const c = ALL_EX.filter((e) => e.warmup && isDone(e.id)).map((e) => e.id);
  // まだ足りないときの候補（重ね線・ゴースティング線）は、今の課題までにたどり着いたものだけ（先の演習は出さない）
  const cur = currentExercise();
  const reached = (id) => !cur || ALL_EX.findIndex((e) => e.id === id) <= ALL_EX.findIndex((e) => e.id === cur.id);
  for (const f of WARMUP_FALLBACK) if (c.length < 2 && !c.includes(f) && reached(f)) c.push(f);
  return c;
}
/** ウォームアップを引く（今日の課題と同じ演習・同じ種類は避ける。plan.js） */
function drawWarmup() {
  const task = currentExercise();
  today().warmup_picks = Plan.pickWarmups(warmupCandidates(), task ? task.id : null);
  save();
}

// ---------- タイマー ----------
// dayKey … セッションを始めた日。日付をまたいでも、チェックはこの日に付ける
// runMs/runSince … このセッションで実際にタイマーが動いていた時間（一時停止中・スリープ中は数えない）
// flushedMs … そのうち、もう記録（draw_sec）に足した分／okDone … 「今日はOK」の時間を越えた
const T = {
  mode: 'normal', phases: [], idx: 0, running: false, endsAt: 0, remaining: 0, finished: false, dayKey: null,
  runMs: 0, runSince: 0, flushedMs: 0, lastTick: 0, okDone: false,
  // total … 今日描く時間（分。今日の画面で選ぶ）／more … 「もう少し描く」（ウォームアップを入れない）
  total: 30, more: false,
};
/** これより長く時計が止まっていたら（PCのスリープなど）、その間は描いた時間に数えない */
const SLEEP_GAP_MS = 3 * 60 * 1000;
/** 時間切れから これ以上遅れて気づいたら（PCのスリープなど）、自動でチェックも次へも進めない */
const LATE_LIMIT_MS = 60 * 1000;
const defaultMode = () => (new Date().getDay() === 6 ? 'free' : 'normal'); // 土曜は全部自由描き
/** 今日のメニューを作るための材料（plan.js の build に渡す） */
function planInput() {
  const d = today();
  const l = currentLesson();
  const e = currentExercise();
  // 課題が進んで、引いてあったウォームアップと同じ演習になったら引き直す
  // 候補から外れたもの（まだたどり着いていない演習）を引いてあったときも引き直す
  const cands = warmupCandidates();
  const stale = d.warmup_picks.some((id) => !cands.includes(id));
  if ((!d.warmup_picks.length && cands.some((id) => !e || id !== e.id)) || stale || (e && d.warmup_picks.includes(e.id))) drawWarmup();
  const free = freePlanToday();
  return {
    total: T.total,
    freeOnly: T.mode === 'free',
    more: T.more,
    warmups: d.warmup_picks.map((id) => EX[id]).filter(Boolean),
    task: l && e ? { id: e.id, name: e.name, desc: e.desc, lessonTitle: l.title, learned: learned(e.id), drawing: !!e.goal } : null,
    free,
    memoryDue: Backend.isTauri ? Study.due(S.studies, todayKey).length : 0,
    headDay: free.title === '頭部の立体',
  };
}

/** メニューの項目のお手本の図の id（無ければ null） */
function figFor(item) {
  if (!item) return null;
  if (item.exId && Examples.has(item.exId)) return item.exId;
  if (item.kind === 'headdrill') return 'free:head';
  if (item.kind === 'free') return Examples.forFree(item.freeTitle);
  return null;
}

function buildPhases() {
  T.phases = Plan.build(planInput());
}
/** このセッションで描いた時間（ミリ秒） */
function sessionElapsed() {
  return T.runMs + (T.running ? Math.max(0, Date.now() - T.runSince) : 0);
}
// ---------- 課題を描いた時間（演習ごと） ----------
// タイマーが動いていて、今の項目が Drawabox の課題のあいだだけ数える。30秒ごとと項目の区切りで記録に足す
const EXT = { id: null, ms: 0, last: 0 };
function exTick() {
  const p = T.phases[T.idx];
  const id = T.running && p && p.kind === 'drawabox' && p.exId ? p.exId : null;
  const now = Date.now();
  if (id !== EXT.id) {
    flushExTime();
    EXT.id = id;
    EXT.ms = 0;
    EXT.last = now;
    return;
  }
  if (!id) return;
  const gap = now - EXT.last;
  EXT.last = now;
  if (gap > 0 && gap < SLEEP_GAP_MS) EXT.ms += gap;
  if (EXT.ms >= 30000) flushExTime();
}
function flushExTime() {
  if (!EXT.id || EXT.ms < 1000) return;
  const sec = Math.floor(EXT.ms / 1000);
  EXT.ms -= sec * 1000;
  Progress.addTime(S, EXT.id, sec);
  const day = dayRecord(T.dayKey || todayKey);
  if (!day.drill_sec) day.drill_sec = {};
  day.drill_sec[EXT.id] = (day.drill_sec[EXT.id] || 0) + sec;
  progressChanged({ quiet: true });
}

/** タイマーを止める（描いた時間を足し込んでから） */
function stopRunning() {
  exTick();
  if (T.running) {
    T.runMs += Math.max(0, Date.now() - T.runSince);
    T.running = false;
  }
  flushDrawTime();
  exTick();
}
/** 描いた時間を、セッションを始めた日の記録に足す（秒単位） */
function flushDrawTime() {
  if (!T.dayKey) return;
  const add = Math.floor((sessionElapsed() - T.flushedMs) / 1000);
  if (add <= 0) return;
  const rec = dayRecord(T.dayKey);
  rec.draw_sec = (rec.draw_sec || 0) + add;
  T.flushedMs += add * 1000;
  save();
}
const okMs = () => Math.max(1, Number(S.settings.min_minutes) || 2) * 60000;

/** 決めた時間（既定2分）を越えた：今日はOK */
function creditOk() {
  T.okDone = true;
  const rec = dayRecord(T.dayKey || todayKey);
  const first = !Habit.practiced(rec);
  rec.ok = true;
  rec.rest = false; // 描いたので、休み券は使わなかったことにする
  save();
  renderStreak();
  renderOkLine();
  if (first) {
    chime('ok');
    // ミニ表示では、タイマーの下の1行が緑になるのと音だけにする（小さな窓をふさがないように）
    if (!document.body.classList.contains('mini')) toast(`${S.settings.min_minutes}分たちました。今日はOK！ このまま続けても、ここで終えても大丈夫です。`);
  }
}

function resetTimer() {
  stopRunning();
  buildPhases();
  T.idx = 0;
  T.finished = false;
  T.dayKey = null;
  T.remaining = T.phases[0].min * 60000;
  T.runMs = 0;
  T.flushedMs = 0;
  T.okDone = false;
  renderTimer();
}
/** まだ何も始めていない（または終わった）状態か */
function timerIdle() {
  if (!T.phases.length) return true;
  return !T.running && (T.finished || (T.idx === 0 && T.remaining === T.phases[0].min * 60000));
}
function startPause() {
  ensureAudio();
  if (T.finished) resetTimer();
  if (T.running) {
    T.remaining = Math.max(0, T.endsAt - Date.now());
    stopRunning();
  } else {
    // 前の日に一時停止したままのセッションは、そこで終えて、今日の分を新しく始める
    if (T.dayKey && T.dayKey !== todayKey) resetTimer();
    T.dayKey ||= todayKey;
    T.endsAt = Date.now() + T.remaining;
    T.runSince = Date.now();
    T.lastTick = T.runSince;
    T.running = true;
  }
  renderTimer();
}
/**
 * 区切りを終える。
 * byTime=true … 時間切れ。チェックを付け、設定によっては次の区切りを自動で始める
 * byTime=false … 「次へ」で飛ばした（チェックは付けない）
 * lateMs … 時間切れから何ミリ秒遅れて気づいたか。大きいとき（スリープ明けなど）は誰も描いていなかった
 *          かもしれないので、チェックも自動の次へもせずに止める
 */
function finishPhase(byTime, lateMs = 0) {
  const p = T.phases[T.idx];
  // 保存して、次の項目が別のキャンバスなら、それを開く
  const nx = T.phases[T.idx + 1];
  exTick();
  autoSave(nx && nx.key !== p.key ? nx.key : null, countAfterSave(p));
  const wasRunning = T.running;
  const tooLate = byTime && lateMs > LATE_LIMIT_MS;
  const credit = byTime && !tooLate;
  const rec = dayRecord(T.dayKey || todayKey);
  if (credit) {
    rec.checks[p.key] = true;
    save();
    renderChecklist();
  }
  if (T.idx < T.phases.length - 1) {
    const scheduledEnd = T.endsAt;
    T.idx++;
    T.remaining = T.phases[T.idx].min * 60000;
    if (credit && wasRunning && S.settings.auto_advance) {
      // 少しの遅れで後ろの区切りがずれないよう、予定の終了時刻から続ける
      T.endsAt = scheduledEnd + T.remaining;
    } else {
      stopRunning();
    }
  } else {
    stopRunning();
    T.finished = true;
    T.remaining = 0;
    if (credit) {
      rec.sessions = (rec.sessions || 0) + 1;
      save();
    }
  }
  if (tooLate) {
    toast('タイマーが止まっている間（スリープなど）に時間が過ぎたので、一時停止しました。描いた分はチェックリストで付けてください。');
  } else if (byTime) {
    chime(T.finished ? 'done' : 'next');
    Backend.attention().catch(() => {});
  }
  if (T.finished) doneDay = T.dayKey;
  renderTimer();
  renderStreak();
  if (T.finished) renderStart();
}

function onDayChange(k) {
  // 入力中の1行メモが前の日の内容のまま今日に書かれないよう、いったん外す
  const memo = $('#memo');
  if (document.activeElement === memo) memo.blur();
  todayKey = k;
  doneDay = null;
  // 動いていないセッション（一時停止中も）は、前の日の分として終える。動いているものは始めた日のまま続ける
  if (!T.running) {
    T.mode = defaultMode();
    T.more = false;
    T.total = Plan.clampMin(S.settings.plan_min);
    resetTimer();
  }
  renderToday();
}

setInterval(() => {
  exTick();
  if (T.running) {
    // 長く止まっていた（スリープなど）なら、その間は描いた時間から外す
    const now = Date.now();
    const gap = now - T.lastTick;
    if (gap > SLEEP_GAP_MS) T.runSince += gap;
    T.lastTick = now;
    if (!T.okDone && sessionElapsed() >= okMs()) creditOk();
    if (sessionElapsed() - T.flushedMs >= 60000) flushDrawTime();
  }
  if (T.running && Date.now() >= T.endsAt) finishPhase(true, Date.now() - T.endsAt);
  else if (T.running) renderTimerTime();
  // 日付が変わったら「今日」を切り替える
  const k = dateKey();
  if (k !== todayKey) onDayChange(k);
}, 250);

const fmt = (ms) => {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

function renderTimerTime() {
  const ms = T.running ? Math.max(0, T.endsAt - Date.now()) : T.remaining;
  $('#timer-display').textContent = T.finished ? 'おつかれさま' : fmt(ms);
  const p = T.phases[T.idx];
  if (p) {
    const ratio = 1 - ms / (p.min * 60000);
    const seg = $$('#phase-bar .seg')[T.idx];
    if (seg) seg.style.setProperty('--fill', `${Math.min(100, Math.max(0, ratio * 100))}%`);
  }
  document.title = T.running ? `${fmt(ms)} ${p.label} - お絵描き練習帳` : 'お絵描き練習帳';
  renderOkLine();
}

/** タイマーの下の「あと1:12で今日はOK」／「今日はOK」 */
function renderOkLine() {
  const el = $('#ok-line');
  const end = $('#t-end');
  if (!T.dayKey) {
    el.textContent = '';
    end.hidden = true;
    return;
  }
  const ok = T.okDone || Habit.practiced(S.days[T.dayKey]);
  el.classList.toggle('done', ok);
  el.textContent = ok
    ? '✓ 今日はOK。続けても、ここで終えてもいい'
    : `あと ${fmt(Math.max(0, okMs() - sessionElapsed()))} で今日はOK`;
  end.hidden = !ok;
}

function renderTimer() {
  const total = T.phases.reduce((a, p) => a + p.min, 0);
  $('#phase-bar').innerHTML = T.phases.map((p, i) => {
    const cls = T.finished || i < T.idx ? 'done' : i === T.idx ? 'current' : '';
    return `<div class="seg ${cls} k-${p.key}" style="flex:${p.min / total} 1 0" title="${esc(p.label)} ${p.min}分"><span>${esc(p.short || p.label)} ${p.min}分</span></div>`;
  }).join('');
  const p = T.phases[T.idx];
  $('#phase-label').textContent = T.finished ? '今日のセッションは終わりです' : `${T.idx + 1}/${T.phases.length}　${p.label}`;
  $('#phase-label').className = `phase-label k-${T.finished ? 'done' : p.key}`;
  $('#phase-hint').textContent = T.finished ? '描いた絵をSAI2から書き出して、1行メモを残しましょう。' : '';
  $('#t-start').textContent = T.finished ? 'もう一度' : T.running ? '一時停止' : (T.remaining < p.min * 60000 ? '再開' : '開始');
  $('#t-start').classList.toggle('running', T.running);
  renderTimerTime();
  // タイマーが動いている間は、お知らせを出さない（一時停止中は出してよい）
  if (T.running !== sentRunning) {
    sentRunning = T.running;
    Backend.setSessionRunning(T.running).catch(() => {});
  }
  const busy = !timerIdle();
  if (busy !== shownBusy) {
    shownBusy = busy;
    renderStart();
  }
  document.body.classList.toggle('in-session', busy);
  renderNow();
}
let sentRunning = null;
let shownBusy = null;

// ---------- 音 ----------
let audioCtx = null;
function ensureAudio() {
  try { audioCtx ||= new AudioContext(); } catch (_) { /* 音が出せない環境 */ }
}
function chime(kind) {
  if (!S.settings.sound) return;
  ensureAudio();
  if (!audioCtx) return;
  const notes = kind === 'done' ? [660, 880, 1175] : kind === 'ok' ? [523, 659, 784] : [880, 660];
  notes.forEach((f, i) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    const t = audioCtx.currentTime + i * 0.22;
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(g).connect(audioCtx.destination);
    o.start(t);
    o.stop(t + 0.65);
  });
}

// ---------- 今日 ----------
// チェックが1つでもある・ジェスチャーを描いた・決めた分数（2分）描いた日は「練習した日」
const activeDay = (k) => Habit.practiced(S.days[k]);
const goal = () => Habit.clampGoal(S.settings.weekly_target);
const thisWeek = () => Habit.week(S.days, Habit.weekStart(todayKey), goal());

/** 見出しの「今週 3/5日・2週連続」 */
function renderStreak() {
  const w = thisWeek();
  const n = Habit.weekStreak(S.days, todayKey, goal());
  const el = $('#streak');
  el.textContent = `今週 ${Math.min(w.done + w.rest, 7)}/${w.target}日${w.achieved ? ' 達成' : ''}${n ? `・${n}週連続` : ''}`;
  el.classList.toggle('ok', w.achieved);
  el.title = '週の目標は設定で変えられます。休み券の日も1日として数えます。';
}

// ---------- 始める（2分だけ描く）／今日はOK ----------
const MOODS = ['しんどい', 'だるい', 'ふつう', 'まあまあ', 'いい'];
/** タイマーとほかの道具のカードを、始める前から出しておくか */
let showAll = false;

function moodButtons(action) {
  return `<div class="moods">${MOODS.map((m, i) => `<button class="mood" data-action="${action}" data-mood="${i + 1}"><b>${i + 1}</b><span>${m}</span></button>`).join('')}</div>`;
}

function moodSummary() {
  const m = Habit.moodStats(S.days);
  if (m.n >= 3) {
    return `<p class="mood-line">これまで（${m.n}回）の気分：始める前 <b>${m.before.toFixed(1)}</b> → 描いた後 <b>${m.after.toFixed(1)}</b>。${m.better}回は、描いた後の方が良くなっています。</p>`;
  }
  return m.n ? `<p class="mood-line muted">始める前と描いた後の気分を、あと${3 - m.n}回記録すると平均が出ます。</p>` : '';
}

/** 「終える」で終えたセッションの日。日付をまたいだセッションでも、その日のふりかえりを出すため */
let doneDay = null;
/** ふりかえり（描いた後の気分・次の1枚）を書き込む日 */
const reviewKey = () => (doneDay && S.days[doneDay] ? doneDay : todayKey);

function renderStart() {
  const el = $('#start-card');
  const inSession = !timerIdle();
  const key = reviewKey();
  const rec = dayRecord(key);
  const done = Habit.practiced(rec);
  el.hidden = inSession;
  document.body.classList.toggle('pre-start', !inSession && !done && !showAll);
  if (inSession) return;
  // 「次の1枚」を入力している最中は描き直さない（入力が途切れないように）
  if (document.activeElement && document.activeElement.id === 'next-input' && el.contains(document.activeElement)) return;
  if (!done) {
    const next = Habit.latestNext(S.days, todayKey);
    const canRest = Habit.canUseTicket(S.days, todayKey);
    const nudge = !S.settings.reminder_on && localStorage.getItem('oekaki-nudge-off') !== '1'
      ? `<p class="nudge">いつ描くかを決めておくと、続けやすくなります。<button class="link small" data-action="go-reminder">時刻を決める</button><button class="link small muted" data-action="nudge-off">表示しない</button></p>`
      : '';
    el.innerHTML = `
      <div class="start-head"><h2>今日は何分描く？</h2><span class="muted">選ぶと、その時間に合わせたメニューができます。${S.settings.min_minutes}分たてば今日はOK</span></div>
      <p class="how">① 時間を選ぶ → ② メニューを確かめる（図を押すと、描く順番を動きで見られます）→ ③ いまの気分を押すと始まります。区切りごとに音が鳴って、次の項目へ進みます。</p>
      <div class="plan-mins">${Plan.MINUTES.map((m) => `<button class="plan-min ${m === T.total ? 'on' : ''}" data-action="plan-min" data-min="${m}"><b>${m}</b>分</button>`).join('')}
        <label class="check plan-free"><input type="checkbox" id="plan-free" ${T.mode === 'free' ? 'checked' : ''}> 今日は全部自由描き</label></div>
      ${planListHtml(T.phases, { preview: true })}
      ${next ? `<p class="start-next">前回決めた最初の1枚：<b>${esc(next.text)}</b></p>` : ''}
      ${rec.rest ? `<p class="rest-note">今日は休み券を使いました。ゆっくり休んでください。描くなら下から始められます（描いたら券は戻ります）。<button class="link small" data-action="rest-undo">取り消す</button></p>` : ''}
      <p class="ask">いまの気分は？ <span class="muted">押すと${T.total}分のメニューが始まります${S.settings.sai2_exe ? '（SAI2も開きます）' : ''}</span></p>
      ${moodButtons('start')}
      <div class="start-foot">
        <button class="link small" data-action="start" data-mood="0">気分は飛ばして始める</button>
        ${canRest ? `<button class="link small" data-action="rest-use">今日は休む（休み券：今週あと${Habit.ticketsLeft(S.days, todayKey)}枚）</button>` : ''}
        <span class="sp"></span>
        <button class="link small" data-action="show-all">${showAll ? 'タイマーとほかの道具をたたむ' : 'タイマーとほかの道具を見る'}</button>
      </div>
      ${moodSummary()}
      ${nudge}
      ${PiecesView.startLine(false)}
      ${FixedView.startLine(false)}`;
    return;
  }
  const mins = Math.round((rec.draw_sec || 0) / 60);
  const paper = Habit.paperMin(rec);
  const drew = [mins ? `タイマーで${mins}分` : '', paper ? `紙で${paper}分` : ''].filter(Boolean).join('、');
  const past = key !== todayKey;
  const after = rec.mood_after
    ? `<p class="mood-line">${rec.mood_before ? `気分：始める前 <b>${rec.mood_before}</b> → 描いた後 <b>${rec.mood_after}</b>` : `描いた後の気分：<b>${rec.mood_after}</b>`}　<button class="link small" data-action="mood-after-redo">付け直す</button></p>`
    : `<p class="ask">描いてみて、いまの気分は？</p>${moodButtons('mood-after')}`;
  el.innerHTML = `
    <div class="start-head"><h2>✓ ${past ? `${esc(jpDate(key))}の分はOK` : '今日はOK'}</h2><span class="muted">${drew ? `${drew}描きました` : ''}</span>
      ${past ? '<button class="link small" data-action="review-close">今日の画面にする</button>' : ''}</div>
    ${after}
    ${pastCompareHtml(key)}
    <label class="field-label" for="next-input">次に描く最初の1枚（決めておくと、次に始めるのが楽になります）</label>
    <input id="next-input" type="text" maxlength="100" placeholder="例：箱を3つ／好きなキャラの顔を正面から" value="${esc(rec.next || '')}">
    <div class="start-foot">
      <span class="more-label">もう少し描く：</span>${[10, 20, 30].map((m) => `<button class="small" data-action="more" data-min="${m}">${m}分</button>`).join('')}
      ${dueLine()}
      ${PiecesView.startLine(true)}
      ${FixedView.startLine(true)}
    </div>
    ${rec.mood_after ? moodSummary() : ''}`;
}

/**
 * 描き終えたあと：その日の絵と、同じ種類の1週間前・1か月前の絵を並べる（作品のフォルダから）。
 * 押すと作品の画面で2枚を大きく見比べる
 */
let pastCmpLoading = false;
function pastCompareHtml(key) {
  if (!Backend.isTauri || !S.settings.watch_dir) return '';
  if (!G.items.length && !pastCmpLoading) {
    pastCmpLoading = true;
    loadGallery().catch(() => {}).finally(() => { pastCmpLoading = false; if (G.items.length) renderStart(); });
    return '';
  }
  const rows = Study.comparePicks(G.items, key, kindOf);
  if (!rows.length) {
    return '<p class="note past-note">保存したこの日の絵が作品のフォルダに出ると、ここに1週間前・1か月前の同じ種類の絵と並べます。</p>';
  }
  // todayRel … 比べる相手（今日の絵）。今日の絵そのもののマスでは空
  const cell = (item, label, todayRel) => {
    if (!item) {
      return `<div class="pc-cell empty"><span class="pc-label">${label}</span><span class="muted">まだありません</span></div>`;
    }
    const d = parseKey(item.date);
    const date = `${d.getMonth() + 1}月${d.getDate()}日`;
    const attrs = todayRel ? `data-action="pc-compare" data-a="${esc(item.rel)}" data-b="${esc(todayRel)}"` : `data-action="open-art" data-rel="${esc(item.rel)}"`;
    return `<button class="pc-cell" ${attrs} title="${todayRel ? 'この日の絵と大きく見比べる' : ''}">
        <img loading="lazy" src="${esc(artSrc(item))}" alt="">
        <span class="pc-label">${label}<span class="muted">（${date}）</span></span>
      </button>`;
  };
  const kindName = (k) => (ART_KINDS.find((x) => x.id === k) || {}).label || k;
  return `<div class="past-cmp">
      <h3>前の自分と比べる</h3>
      ${rows.map((r) => `<div class="pc-row">
        <div class="pc-kind">${esc(kindName(r.kind))}</div>
        ${cell(r.month, '1か月前', r.today.rel)}
        ${cell(r.week, '1週間前', r.today.rel)}
        ${cell(r.today, key === todayKey ? '今日' : 'この日', '')}
      </div>`).join('')}
      <p class="note">昔の絵を押すと、作品の画面で並べて大きく見られます。線のふるえ・形の取り方・迷い線の数など、1つだけ違いを探してみてください。</p>
    </div>`;
}

/** 今日記憶で描く絵があれば、そのボタン（終えたあとのカード用） */
function dueLine() {
  const due = Study.due(S.studies, todayKey);
  if (!due.length || !Backend.isTauri) return '';
  return `<button class="small" data-action="memory-open" data-path="${esc(due[0].path)}">今日の描き直し「${esc(due[0].name)}」を記憶で描く${due.length > 1 ? `（ほか${due.length - 1}枚）` : ''}</button>`;
}

/**
 * 始める。mood … 始める前の気分（1〜5）。0＝記録しない、-1＝「もう少し描く」（気分は聞かない）
 * タイマーを動かし、SAI2 を開き（もう起動していれば前に出す）、設定によってはミニ表示にする。
 */
async function startSession(mood) {
  if (RelocateView.busy()) { toast('作品フォルダの引っ越しが終わってから始めてください'); return; }
  ensureAudio();
  doneDay = null;
  showTab('today');
  const rec = today();
  // 始める前の気分：その日まだ描き終えていなければ、いちばん新しい「始める」の気分にする
  if (mood > 0 && (!rec.mood_before || !Habit.practiced(rec))) {
    rec.mood_before = mood;
    save(true);
  }
  if (T.finished) resetTimer();
  if (!T.running) startPause();
  renderStart();
  if (Backend.isTauri) {
    try {
      const r = await Backend.startDrawing(currentPart());
      await afterSai2Start(r);
    } catch (e) {
      toast('SAI2 を開けませんでした：' + e);
    }
  }
  if (S.settings.session_mini && !document.body.classList.contains('mini')) await toggleMini();
}

/** いまの項目（チェックリストの key：warmup / drill / free）。項目ごとのキャンバスの名前に使う */
function currentPart() {
  const p = T.phases[T.idx];
  return p ? p.key : null;
}

/** キャンバスの名前の項目（「課題」など） */
const PART_LABEL = { warmup: 'ウォームアップ', drill: '課題', free: '自由描き' };

/**
 * 区切りと終わりに、SAI2 で保存させる（Ctrl+S）。保存した絵は作品の画面に出る。
 * next … 次の項目（別のキャンバスにするとき）。保存できたら、次の項目のキャンバスを SAI2 で開く
 */
let lastAutoSave = 0;
function autoSave(next, onSaved) {
  if (!Backend.isTauri || !S.settings.auto_save || !S.settings.sai2_exe) return;
  // 続けて押されたときは1回だけ（次のキャンバスを開くときは、もう一度保存する）
  if (!next && Date.now() - lastAutoSave < 5000) return;
  lastAutoSave = Date.now();
  writeNow().then(() => Backend.saveSai2()).then(async (r) => {
    if (r.saved && onSaved) setTimeout(onSaved, 1500);
    if (r.saved && next && S.settings.canvas_per_item && PART_LABEL[next]) {
      // 保存が終わるのを少し待ってから、次の項目のキャンバスを開く
      await new Promise((res) => setTimeout(res, 900));
      const o = await Backend.startDrawing(next);
      await afterSai2Start(o, '保存して、');
      return;
    }
    if (r.saved) toast('SAI2 で保存しました（Ctrl+S）');
    else if (r.reason === 'other_doc') toast('SAI2 で今日のキャンバス以外の絵を開いているので、自動では保存しませんでした');
    else if (r.reason === 'other_app') toast('ほかのアプリを使っていたので、SAI2 の自動保存と次のキャンバスを開くのはしませんでした');
  }).catch(() => {});
}

// ---------- 課題とウォームアップの絵を数える ----------
/** 課題かウォームアップの項目なら、保存したあとに数える・測る関数（数える演習でも線・楕円の演習でもなければ null） */
function countAfterSave(p) {
  if (p && p.kind === 'warmup') {
    const d = T.dayKey || todayKey;
    // 数えたあとに、線のうまさも測る（線の上達の画面・記録に出る）
    return async () => {
      await countWarmup(d);
      if (Backend.isTauri && S.settings.watch_dir) await Check.measureNew(await Backend.scan(S.settings.watch_dir));
    };
  }
  if (!p || p.kind !== 'drawabox' || !p.exId) return null;
  const ex = EX[p.exId];
  if (!ex || !((ex.goal && ex.goal.count) || Check.LINE_EXERCISES.includes(ex.id))) return null;
  const day = T.dayKey || todayKey;
  return () => countDrill(ex.id, day);
}

/** その日の part（課題・ウォームアップ）のキャンバス（PSD か、同じ名前で書き出した画像）。いちばん新しいもの */
async function canvasOf(day, part, items = null) {
  const dir = S.settings.watch_dir;
  if (!Backend.isTauri || !dir) return null;
  const stem = `oekaki_${day}_${PART_LABEL[part]}`;
  if (!items) items = await Backend.scan(dir);
  const hit = items.filter((i) => Study.baseName(i.rel).replace(/\.[^.]+$/, '') === stem);
  hit.sort((a, b) => b.mtime - a.mtime);
  return hit[0] || null;
}

/** 画像を読み込んで、画素（白い紙の上）にする。長い辺は max まで縮める。→ { img, k（縮め具合） } */
async function loadPixelsScaled(path, max) {
  const bmp = await createImageBitmap(new Blob([await Backend.readImage(path)]));
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(bmp.width * k));
  cv.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
  if (bmp.close) bmp.close();
  return { img: ctx.getImageData(0, 0, cv.width, cv.height), k };
}
/** 数えるための画素（長い辺 1600 まで） */
const loadPixels = async (path) => (await loadPixelsScaled(path, 1600)).img;

/**
 * その日の課題の絵から、描いた形の数を数えて演習の進み具合に入れる。線・楕円の演習なら、うまさも測って記録する。
 * manual … ボタンから（結果を必ず知らせる）
 */
async function countDrill(id, day, manual = false) {
  const ex = EX[id];
  const counts = !!(ex.goal && ex.goal.count);
  const measures = Check.LINE_EXERCISES.includes(id);
  try {
    const files = Backend.isTauri && S.settings.watch_dir ? await Backend.scan(S.settings.watch_dir) : [];
    const item = await canvasOf(day, 'drill', files);
    // 課題を、ウォームアップのキャンバスに描いていることもある（平面や箱なら見分けられる）
    const warm = counts ? await countWarmup(day, { task: ex, files, quiet: true }) : [];
    const stray = (warm.find((w) => w.ex.id === id) || { n: 0 }).n;
    const strayText = stray ? `「ウォームアップ」のキャンバスの${Progress.countWord(ex)} ${stray}${ex.goal.unit || ''}も、「${ex.name}」の数に足しました。` : '';
    if (!item) {
      if (stray) toast(strayText);
      else if (manual) toast(S.settings.watch_dir
        ? `この日の「課題」のキャンバス（oekaki_${day}_課題）が見つかりませんでした。描いた時間で進みます`
        : '作品のフォルダが決まっていないので数えられませんでした（SAI2 を一度開くと決まります）。描いた時間で進みます');
      return;
    }
    const msgs = [];
    if (counts) {
      const by = ex.goal.by || 'blobs';
      const all = Strokes.countAll(await loadPixels(item.path), Ink);
      const snap = {};
      for (const k of Strokes.KINDS) snap[k] = all[k];
      const got = Progress.recordCount(dayRecord(day), id, Strokes.pick(all, by), by, snap);
      progressChanged();
      const open = by === 'planes' ? all.openQuads.length : 0;
      const extra = (by === 'planes' ? `キャンバス全体のまっすぐな線は ${all.lines}本。` : '')
        + (open ? `対角線が2本そろっていない平面 ${open}枚は、数えていません。` : '') + strayText;
      msgs.push(`課題の絵を数えました：「${ex.name}」の${Progress.countWord(ex)} ${got}${ex.goal.unit || ''}（${jpDate(day)}の分）。${extra}違っていたら、レッスンの画面の ± で直せます。`);
    }
    if (measures) {
      const { img, k } = await loadPixelsScaled(item.path, Check.MAX_SIDE);
      await new Promise((r) => setTimeout(r, 30)); // 測る前に画面を動かしておく
      const key = item.source || item.path;
      const r = Check.autoRecord({ path: key, name: Study.fileName(key), date: day, ex: id, want: (Check.practiceOf(item) || {}).want }, img, k);
      msgs.push(Check.autoText(r));
      if ($('#page-history').classList.contains('active')) renderHistory();
    }
    if (msgs.length) toast(msgs.join(' '));
  } catch (e) {
    if (manual) toast('絵を数えられませんでした：' + e);
  }
}

/**
 * その日のウォームアップの絵から、引いたウォームアップの演習ごとに数えて、進み具合に入れる。
 * task … その日の課題（間違えてこのキャンバスに描いた平面や箱を、課題の分に入れる）
 * files … 作品のフォルダの一覧（読んであれば）、quiet … 知らせない
 * → [{ ex, n }]（数えなかったら空）
 */
async function countWarmup(day, { task = null, files = null, quiet = false } = {}) {
  try {
    const picks = (dayRecord(day).warmup_picks || []).map((id) => EX[id]).filter((ex) => ex && ex.goal && ex.goal.count);
    if (!picks.length && !task) return [];
    const item = await canvasOf(day, 'warmup', files);
    if (!item) return [];
    const all = Strokes.countAll(await loadPixels(item.path), Ink);
    const got = Progress.recordWarm(dayRecord(day), picks, all.mixed, task);
    progressChanged();
    const seen = got.filter((g) => g.n > 0);
    if (!quiet && seen.length) toast(`ウォームアップの絵を数えました：${seen.map(warmText).join('・')}。レッスンの数に入れました`);
    return got;
  } catch (e) {
    return []; // ウォームアップは、数えられなくても困らないので知らせない
  }
}
const warmText = ({ ex, n }) => `${ex.name} ${n}${ex.goal.unit || ''}`;

/**
 * まだ数えていないウォームアップの絵（この数え方が無かった版で描いた絵・保存だけして終えた日の絵）を、起動のあとに数える。
 * 数えた日には warm_counts が入るので、次からは数えない。古い日まではさかのぼらない
 */
async function countPastWarmups() {
  if (!Backend.isTauri || !S.settings.watch_dir || loadFailed) return;
  const from = Habit.addDaysKey(todayKey, -14);
  const days = Object.keys(S.days).filter((d) => d >= from && d <= todayKey
    && (S.days[d].warmup_picks || []).length && !Object.keys(S.days[d].warm_counts || {}).length).sort();
  if (!days.length) return;
  const files = await Backend.scan(S.settings.watch_dir);
  const sum = new Map();
  for (const d of days) {
    if (T.running) return; // 描き始めたら、続きは次の起動のときに
    for (const g of await countWarmup(d, { files, quiet: true })) {
      const s = sum.get(g.ex.id) || { ex: g.ex, n: 0 };
      s.n += g.n;
      sum.set(g.ex.id, s);
    }
    await new Promise((r) => setTimeout(r, 50)); // 画面が固まらないように、1枚ずつ間をあける
  }
  const seen = [...sum.values()].filter((g) => g.n > 0);
  if (seen.length) toast(`まだ数えていなかったウォームアップの絵を数えました：${seen.map(warmText).join('・')}`);
}

/** まだ測っていない練習の絵（この60日）の線のうまさを、起動のあとに測る。描き始めていたら、次の機会にする */
async function measurePast() {
  if (!Backend.isTauri || !S.settings.watch_dir || loadFailed || T.running) return;
  await Check.measureNew(await Backend.scan(S.settings.watch_dir));
}

/** SAI2 を開いたあと：見つけた場所・作ったキャンバスのフォルダを覚えて、知らせる */
async function afterSai2Start(r, lead = '') {
  const msgs = [];
  if (r.found_exe) {
    S.settings.sai2_exe = r.found_exe;
    msgs.push(`SAI2 を見つけました（${r.found_exe}）。`);
  }
  // 作品の画面で見るフォルダが未設定なら、キャンバスを作ったフォルダにする（PNG もここへ書き出す）
  if (r.canvas_dir && !S.settings.watch_dir) {
    const err = await armWatch(r.canvas_dir);
    if (!err) S.settings.watch_dir = r.canvas_dir;
  }
  if (r.found_exe || r.canvas_dir) save(true);
  const fname = r.file ? r.file.split(/[\\/]/).pop() : '';
  const kind = Study.kindFromName(fname);
  const what = kind ? `「${PART_LABEL[kind]}」のキャンバス` : '今日のキャンバス';
  if (r.opened) msgs.push(`${lead}${what}を開きました（${fname}）`);
  else if (r.already_open) msgs.push(`${what}は SAI2 でもう開いています。SAI2 のタブで「${fname}」に切り替えてください`);
  else if (r.created && r.file) msgs.push(`${what}を作りました：${fname}`);
  if (r.notes && r.notes.length) msgs.push(...r.notes);
  else if (r.opened || r.already_open) { /* 開いたことは上で知らせた */ }
  else if (r.running && !r.focused) msgs.push('SAI2 はもう起動しています');
  else if (r.running) msgs.push('SAI2 はもう起動しているので、前に出しました（新しいキャンバスは開いていません）');
  if (msgs.length) toast(msgs.join(' '));
  if ($('#page-settings').classList.contains('active')) renderSettings();
}

/** 「今日はここまで」：タイマーを止めて、描いた後の気分と次の1枚を聞く */
async function endToday() {
  autoSave(null, countAfterSave(T.phases[T.idx]));
  stopRunning();
  doneDay = T.dayKey;
  resetTimer();
  if (document.body.classList.contains('mini')) await toggleMini();
  showTab('today');
  $('#start-card').scrollIntoView({ block: 'start' });
}

/** 休み券を使う。使えなかったら false */
function useTicket() {
  if (!Habit.canUseTicket(S.days, todayKey)) return false;
  today().rest = true;
  save(true);
  renderStreak();
  renderStart();
  toast('休み券を使いました。今週の目標に1日として数えます。');
  return true;
}

/**
 * メニューの一覧。preview … 始める前（ウォームアップの引き直しを出す）。
 * 始めた後は、終えた項目・今の項目に印を付ける
 */
function planListHtml(items, { preview = false } = {}) {
  let firstWarm = true;
  return `<ol class="plan-list ${preview ? 'preview' : 'compact'}">${items.map((it, i) => {
    const st = preview ? '' : T.finished || i < T.idx ? 'done' : i === T.idx ? 'current' : '';
    const fig = figFor(it);
    const thumb = fig ? `<button class="plan-thumb" data-action="fig-open" data-fig="${esc(fig)}" title="描く順番を動きで見る">${Examples.svg(fig, 'ex-svg')}</button>` : '<span class="plan-thumb none"></span>';
    const reroll = preview && it.kind === 'warmup' && firstWarm ? ' <button class="link small" data-action="reroll">ウォームアップを引き直す</button>' : '';
    if (it.kind === 'warmup') firstWarm = false;
    return `<li class="plan-item k-${it.key} ${st}">
      ${preview ? thumb : ''}
      <div class="plan-text"><div class="plan-label"><span class="plan-no">${st === 'done' ? '✓' : i + 1}</span>${esc(it.label)}<span class="plan-min-badge">${it.min}分</span>${reroll}</div>
        ${preview ? `<div class="plan-desc">${esc(shortDesc(it.desc))}</div>` : ''}</div>
    </li>`;
  }).join('')}</ol>`;
}
/** 説明の最初の文だけ（一覧では短く） */
const shortDesc = (d) => {
  const i = d.indexOf('。');
  return i > 0 && i < d.length - 1 ? d.slice(0, i + 1) : d;
};

const SAI2_RULES = '手ぶれ補正はオフ・取り消し（Ctrl+Z）はしない・拡大と回転はしない・長い線は肩から、引く前に素振り';

/** いまやること：メニューの今の項目を、お手本の図・見るところ・使う道具と一緒に出す */
function renderNow() {
  const el = $('#now-card');
  const p = !timerIdle() && T.phases[T.idx];
  el.hidden = !p;
  if (!p) return;
  if (el.dataset.key === `${T.idx}:${p.label}` && el.innerHTML) {
    // 同じ項目なら、一覧の印だけ更新（ボタンを押している途中で描き直さない）
    el.querySelector('.plan-list').outerHTML = planListHtml(T.phases);
    return;
  }
  el.dataset.key = `${T.idx}:${p.label}`;
  const fig = figFor(p);
  const ex = p.exId ? EX[p.exId] : null;
  const btns = [];
  if (ex) btns.push(`<button class="small" data-url="${esc(ex.lesson.url)}">公式ページ（${esc(ex.lesson.title)}）</button>`);
  if (fig) btns.push(`<button class="small" data-action="fig-open" data-fig="${esc(fig)}">大きく見る・まとめの図</button>`);
  let extra = '';
  if (p.kind === 'drawabox' && ex) {
    btns.unshift(learned(ex.id)
      ? `<button class="small" data-action="learn-open" data-id="${esc(ex.id)}">要点を見直す</button>`
      : `<button class="small primary" data-action="learn-open" data-id="${esc(ex.id)}">まず要点を学ぶ（読む＋クイズ）</button>`);
    if (Check.LINE_EXERCISES.includes(ex.id)) btns.push('<button class="small" data-action="ck-open-today" title="練習の線が、前よりきれいになっているかを見る">線の上達を見る</button>');
    const counts = !!(ex.goal && ex.goal.count), measures = Check.LINE_EXERCISES.includes(ex.id);
    if ((counts || measures) && Backend.isTauri) {
      const what = counts && measures ? '数えて、線のうまさを測ります' : counts ? '描いた形の数を数えます' : '線のうまさを測ります';
      btns.push(`<button class="small" data-action="count-now" data-id="${esc(ex.id)}" title="今日の「課題」のキャンバスを保存してから、${what}（課題の時間が終わると自動で行います）">${counts ? '今の絵を数える' : '今の絵を測る'}</button>`);
    }
    extra += exProgressHtml(ex);
    if (ex.lesson.id !== 'l0') extra += `<p class="now-rules">SAI2で描くときのルール：${esc(SAI2_RULES)}</p>`;
  } else if (p.kind === 'review') {
    btns.push('<button class="small" data-action="go-lessons">レッスンの一覧を開く</button>');
  } else if (p.kind === 'free') {
    const plan = freePlanToday();
    if (plan.title === '分析模写') {
      extra += `<ul class="copy-points">${COPY_POINTS.map((c) => `<li><b>${esc(c.artist)}</b>：${esc(c.points)}</li>`).join('')}</ul>`;
      if ((S.settings.copy_dirs || []).length) btns.push('<button class="small" data-action="go-pick">模写する絵を選ぶ</button>');
    }
    if (Backend.isTauri) {
      for (const t of plan.tools || []) {
        const r = REF_TOOLS[t];
        if (r) btns.push(`<button class="small" data-action="ref-open" data-mode="${r.mode}" ${r.guide ? `data-guide="${r.guide}"` : ''}>${esc(r.label)}</button>`);
      }
    }
    btns.push(PiecesView.nowButton());
  } else if (p.kind === 'memory') {
    const due = dueLine();
    if (due) btns.push(due);
  } else if (p.kind === 'headdrill' && Backend.isTauri) {
    btns.push('<button class="small primary" data-action="ref-open" data-mode="drill">頭の角度ドリルを開く</button>');
  }
  const notes = fig ? Examples.notes(fig) : [];
  el.innerHTML = `
    <div class="now-head"><span class="now-step">いまやること ${T.idx + 1}/${T.phases.length}</span><h2>${esc(p.label)}</h2><span class="pill">${p.min}分</span></div>
    <div class="now-body ${fig ? '' : 'no-fig'}">
      ${fig ? (Demo.has(fig) ? '<div class="now-demo"></div>' : `<button class="now-fig" data-action="fig-open" data-fig="${esc(fig)}" title="大きく見る">${Examples.svg(fig, 'ex-svg')}</button>`) : ''}
      <div class="now-text">
        <p class="now-desc">${esc(p.desc)}</p>
        ${notes.length ? `<div class="now-notes-title">見るところ</div><ul class="now-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
        ${extra}
        <div class="now-buttons">${btns.join('')}</div>
      </div>
    </div>
    ${planListHtml(T.phases)}`;
  // 描く順番を動きで見せる（同じ項目のあいだは作り直さないので、くり返し再生が続く）
  const demo = el.querySelector('.now-demo');
  if (demo) Demo.player(demo, fig);
}

/** お手本の図を大きく出す */
function openFig(id) {
  const ex = EX[id];
  const name = ex ? ex.name : id === 'free:head' ? '頭部の立体' : id === 'free:body' ? '箱と円柱で人体を組む' : '';
  $('#fig-title').textContent = `お手本：${name}`;
  const notes = Examples.notes(id);
  $('#fig-body').innerHTML = `${Demo.has(id) ? '<div class="fig-demo"></div>' : ''}
    <div class="fig-sum">
      <div><div class="now-notes-title">まとめの図</div>${Examples.svg(id, 'ex-svg big')}</div>
      <div>${notes.length ? `<div class="now-notes-title">見るところ</div><ul class="now-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</div>
    </div>
    <p class="note">この図とアニメーションは、要点を見るためにこのアプリで描いた説明用のものです。${ex ? '実際の作例や詳しい手順は公式ページ（英語・無料）で見られます。' : ''}</p>
    ${ex ? `<button class="small" data-url="${esc(ex.lesson.url)}">公式ページ（${esc(ex.lesson.title)}）を開く</button>` : ''}`;
  $('#fig-modal').hidden = false;
  const demo = $('#fig-body .fig-demo');
  if (demo) Demo.player(demo, id);
}

/** お手本を閉じる（中身を消すと、アニメーションも止まる） */
function closeFig() {
  $('#fig-modal').hidden = true;
  $('#fig-body').textContent = '';
}

/** 演習の進み具合（学んだか・数・時間）。数える演習には、数を直す ± を付ける */
function exProgressHtml(ex) {
  const done = isDone(ex.id);
  const pct = Math.round(Progress.ratio(S, ex) * 100);
  const learnedNow = learned(ex.id);
  const status = done ? '<span class="pill ok">完了</span>'
    : !learnedNow ? '<span class="pill warn">まだ学んでいない</span>'
      : ex.goal ? `<span class="pill">${pct}%</span>` : '';
  const cur = currentExercise();
  const active = (cur && cur.id === ex.id) || Progress.ratio(S, ex) > 0;
  const adj = ex.goal && ex.goal.count && !done && active ? `<span class="ex-adj" title="数え間違いを直す">
      <button class="small ghost" data-action="ex-adj" data-id="${esc(ex.id)}" data-n="-1">−1</button>
      <button class="small ghost" data-action="ex-adj" data-id="${esc(ex.id)}" data-n="1">＋1</button>
      <button class="small ghost" data-action="ex-adj" data-id="${esc(ex.id)}" data-n="5">＋5</button></span>` : '';
  const note = !learnedNow && !done && ex.goal && active ? '<div class="ex-progress-note">描いた量は数えています。完了にするには「学ぶ」のクイズに答えてください。</div>' : '';
  return `<div class="ex-progress" data-ex-progress="${esc(ex.id)}">
      <div class="ex-progress-row">${status}${ex.goal ? `<div class="progress"><div style="width:${pct}%"></div></div><span class="ex-progress-label">${esc(Progress.label(S, ex))}</span>` : ''}${adj}</div>
      ${note}
    </div>`;
}
/** 画面に出ている進み具合を、今の値にする */
function renderExProgress() {
  for (const el of document.querySelectorAll('[data-ex-progress]')) {
    const ex = EX[el.dataset.exProgress];
    if (ex) el.outerHTML = exProgressHtml(ex);
  }
}

// ---------- 学ぶ（要点を読む＋クイズ。knowledge.js） ----------
let learnId = null;
function openLearn(id) {
  const ex = EX[id];
  const L = LEARN[id];
  if (!ex || !L) return;
  learnId = id;
  $('#learn-title').textContent = `学ぶ：${ex.name}（${ex.lesson.title}）`;
  const list = (a) => `<ul>${a.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
  const goal = ex.goal ? `<p class="learn-goal">完了の目安：${esc([ex.goal.count ? `描いた形 ${ex.goal.count}${ex.goal.unit || ''}` : '', ex.goal.min ? `描いた時間 ${ex.goal.min}分` : ''].filter(Boolean).join(' か '))}（このアプリでの目安。課題とウォームアップに描いた絵と、課題の時間から自動で測ります）</p>` : '';
  $('#learn-body').innerHTML = `
    <p class="learn-why"><b>なぜやるか</b>　${esc(L.why)}</p>
    ${L.ideas.length ? `<div class="learn-ideas">${L.ideas.map((i) => `<div class="learn-idea"><h3>${esc(i.t)}</h3><p>${esc(i.d)}</p></div>`).join('')}</div>` : ''}
    <div class="learn-cols">
      <div><h3>やり方</h3><ol>${L.how.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div>
      <div><h3>よくある間違い</h3>${list(L.mistakes)}</div>
    </div>
    ${goal}
    <div class="learn-buttons">
      ${Examples.has(id) ? `<button class="small" data-action="fig-open" data-fig="${esc(id)}">お手本の図・動き</button>` : ''}
      <button class="small" data-url="${esc(ex.lesson.url)}">公式ページ（${esc(ex.lesson.title)}・英語）</button>
    </div>
    <div class="learn-quiz">
      <h3>確かめのクイズ ${learned(id) ? '<span class="pill ok">学んだ</span>' : ''}</h3>
      ${L.quiz.map((q, i) => `<fieldset class="quiz-q" data-q="${i}"><legend>${i + 1}. ${esc(q.q)}</legend>
        ${q.c.map((c, j) => `<label><input type="radio" name="quiz-${i}" value="${j}"> ${esc(c)}</label>`).join('')}
        <div class="quiz-why" hidden></div></fieldset>`).join('')}
      <div class="learn-buttons"><button class="small primary" data-action="learn-check">答え合わせ</button><span id="learn-result"></span></div>
    </div>
    <p class="note">どの演習にも共通する心がけ：${esc(LEARN_COMMON.join('・'))}</p>
    <p class="note">この説明は、Drawabox の考え方をこのアプリのために自分の言葉でまとめたものです。詳しい説明と作例は公式ページで見られます。</p>`;
  $('#learn-modal').hidden = false;
  $('#learn-body').scrollTop = 0;
}
function closeLearn() {
  $('#learn-modal').hidden = true;
  learnId = null;
}
function checkLearn() {
  const L = LEARN[learnId];
  if (!L) return;
  let ok = 0;
  L.quiz.forEach((q, i) => {
    const box = $(`#learn-body .quiz-q[data-q="${i}"]`);
    const pick = box.querySelector('input:checked');
    const right = pick && Number(pick.value) === q.a;
    if (right) ok++;
    box.classList.toggle('right', !!right);
    box.classList.toggle('wrong', !right);
    const why = box.querySelector('.quiz-why');
    why.hidden = false;
    why.textContent = right ? `正解。${q.why}` : pick ? `ちがいます。${q.why}` : 'まだ選んでいません。';
  });
  const all = ok === L.quiz.length;
  $('#learn-result').textContent = all ? '全部正解です。この演習を「学んだ」にしました。' : `${ok} / ${L.quiz.length} 問正解。解説を読んで、もう一度答えてみてください。`;
  if (all && !learned(learnId)) {
    Progress.learn(S, learnId, todayKey);
    if (timerIdle()) resetTimer();
    progressChanged();
    renderNowFresh();
  }
}
/** いまやることを作り直す（ボタンの表示が変わったとき） */
function renderNowFresh() {
  const el = $('#now-card');
  el.dataset.key = '';
  renderNow();
}

const CHECK_ITEMS = [
  { key: 'warmup', label: 'ウォームアップを2種類' },
  { key: 'drill', label: 'Drawaboxの課題（途中で止めてよい）' },
  { key: 'free', label: '自由描き（模写かオリジナル）' },
  { key: 'memo', label: '1行メモを書く' },
];
function renderChecklist() {
  const d = today();
  // 今日のメニューで、その項目に使う時間
  const mins = {};
  for (const p of T.phases) mins[p.key] = (mins[p.key] || 0) + p.min;
  $('#checklist').innerHTML = CHECK_ITEMS.map((c) => `
    <label class="check ${d.checks[c.key] ? 'on' : ''}">
      <input type="checkbox" data-check="${c.key}" ${d.checks[c.key] ? 'checked' : ''}>
      <span>${esc(c.label)}${mins[c.key] ? `<span class="muted">　${mins[c.key]}分</span>` : ''}</span>
    </label>`).join('');
  if (document.activeElement !== $('#memo')) $('#memo').value = d.memo || '';
}

// 自由描きのおすすめ（いまやること）から開くお手本窓
const REF_TOOLS = {
  image: { mode: 'image', label: 'お手本窓で原画を開く' },
  gesture: { mode: 'gesture', label: 'ジェスチャーを始める' },
  memory: { mode: 'memory', label: '記憶で描く' },
  head: { mode: 'guide', guide: 'head', label: '頭の十字線ガイド' },
  box: { mode: 'guide', guide: 'box', label: '箱のガイド' },
};

function renderGestureToday() {
  const d = today();
  const parts = [];
  if (d.gestures) parts.push(`ジェスチャー：${d.gestures}枚`);
  if (d.heads) parts.push(`頭の角度ドリル：${d.heads}こ`);
  if (d.figures) parts.push(`人体ドリル：${d.figures}ポーズ`);
  $('#gesture-today').textContent = parts.length ? `今日の${parts.join('　')}` : '';
}

function renderToday() {
  $('#today-date').textContent = jpDate(todayKey);
  renderGestureToday();
  renderStreak();
  renderStart();
  renderNow();
  renderPick();
  renderStudy();
  FixedView.renderToday();
  renderChecklist();
}

// ---------- 模写する絵を選ぶ（くじ：選んだフォルダから3枚） ----------
// 模写用フォルダはいくつでも足せる（copy_dirs）。くじを引くフォルダ（copy_sel）は、フォルダごと・
// 絵師ごとのフォルダごとに、いくつでも選べて、次に開いたときもそのまま（前回選んだフォルダ）。
// 「引く」を押すまでは候補を出さない。フォルダごとの画像の一覧は10分覚えておく（Google ドライブは遅いため）
const PK = { cache: new Map(), busy: false, error: '', errorKey: '', drawn: false };

const copyDirs = () => S.settings.copy_dirs || [];
const copySel = () => S.settings.copy_sel || [];
const pickKey = () => `${todayKey}|${copySel().join('|')}`;

/** フォルダの画像の一覧（同時に何度も読まない） */
function copyItemsOf(dir, fresh) {
  const c = PK.cache.get(dir);
  if (c && c.loading) return c.loading;
  if (!fresh && c && c.items && Date.now() - c.at < 10 * 60 * 1000) return Promise.resolve(c.items);
  const p = Backend.scan(dir).then((items) => {
    PK.cache.set(dir, { items, at: Date.now() });
    return items;
  }, (e) => {
    PK.cache.set(dir, { items: null, at: Date.now(), error: String(e) });
    throw e;
  });
  PK.cache.set(dir, { ...(c || {}), loading: p });
  return p;
}

/** [{ dir, items }]（items はまだ読めていなければ null） */
const pickRoots = () => copyDirs().map((dir) => ({ dir, items: (PK.cache.get(dir) || {}).items || null }));

/** 模写用フォルダからの相対パス（どのフォルダの絵か探す） */
function copyRel(path) {
  const dir = copyDirs().find((d) => Study.inDir(path, d));
  if (dir) return path.slice(dir.replace(/[\\/]+$/, '').length).replace(/^[\\/]+/, '');
  return Study.fileName(path);
}

/** 絵師のフォルダ名から、その絵で見るところ */
function copyPointsFor(group) {
  const g = String(group || '').replace(/[\s　]/g, '');
  if (!g) return null;
  return COPY_POINTS.find((c) => (c.names || [c.artist]).some((n) => g.includes(n))) || null;
}

/** くじを引く（reroll … 引き直し） */
async function makeTodayOffer(reroll) {
  const sel = copySel();
  if (!sel.length || PK.busy) return;
  const key = pickKey();
  PK.busy = true;
  PK.error = '';
  renderPick();
  const started = Date.now();
  try {
    const dirs = copyDirs().filter((dir) => sel.some((k) => Study.sameDir(k, dir) || Study.inDir(k, dir)));
    const failed = [];
    await Promise.all(dirs.map((dir) => copyItemsOf(dir, reroll).catch((e) => failed.push(`${Study.baseName(dir)}：${e}`))));
    if (pickKey() !== key) return; // その間に日付・選んだフォルダが変わった
    const d = today();
    const items = Study.selectedItems(pickRoots(), sel);
    const offer = Study.makeOffer(items, S, todayKey, { exclude: reroll ? d.copy_offer : [] });
    // くじらしく、少しだけ間をおく
    const wait = 650 - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (!offer.length) {
      PK.error = failed.length
        ? `フォルダを読めませんでした（${failed.join('、')}）。Google ドライブのフォルダなら、Google ドライブ for デスクトップが起動してログインしているか確かめてください。`
        : '選んだフォルダには画像（PNG・JPG・WebP など）がありません。';
      PK.errorKey = key;
      return;
    }
    if (failed.length) toast(`読めなかったフォルダがありました（${failed.join('、')}）`);
    d.copy_offer = offer;
    if (reroll) d.copy_rerolls = (d.copy_rerolls || 0) + 1;
    if (!offer.includes(d.copy_pick)) d.copy_pick = '';
    PK.drawn = true;
    save(true);
  } finally {
    PK.busy = false;
    renderPick();
  }
}

/** くじを引くフォルダの選択（チェック） */
function renderPickFolders() {
  const sel = copySel();
  const opts = Study.folderOptions(pickRoots());
  return `<div class="pick-folders"><span class="muted">引くフォルダ（いくつでも）：</span>${opts.map((o) => {
    let n;
    if (o.count != null) n = `${o.count}枚`;
    else {
      const c = PK.cache.get(o.key) || {};
      n = c.error ? '読めません' : '読み込み中…';
    }
    const on = sel.some((k) => Study.sameDir(k, o.key));
    return `<label class="pick-folder ${o.sub ? 'sub' : ''} ${on ? 'on' : ''}" title="${esc(o.key)}">
      <input type="checkbox" data-copy-sel="${esc(o.key)}" ${on ? 'checked' : ''}>${esc(o.sub ? o.label.split(' / ').pop() : o.label)}<span class="muted">（${n}）</span></label>`;
  }).join('')}
    <button class="small ghost" data-action="add-copy-dir">フォルダを足す</button></div>`;
}

function renderPick() {
  const card = $('#pick-card');
  card.hidden = !Backend.isTauri;
  if (card.hidden) return;
  const body = $('#pick-body');
  if (!copyDirs().length) {
    body.innerHTML = `<p class="note">模写したい絵を集めたフォルダを足すと、「引く」を押すたびに、そこから3枚の候補を出します（くじ）。フォルダはいくつでも足せて、絵師ごとのフォルダ（例：「矢野茜」）も選べます。Google ドライブ for デスクトップを入れると、Google ドライブのフォルダも選べます。</p>
      <button class="small primary" data-action="add-copy-dir">フォルダを足す</button>`;
    return;
  }
  // まだ読んでいないフォルダを読む（絵師ごとのフォルダと枚数を出すため）
  for (const dir of copyDirs()) if (!PK.cache.has(dir)) copyItemsOf(dir, false).then(renderPick, renderPick);
  const sel = copySel();
  const d = today();
  const offer = Array.isArray(d.copy_offer) ? d.copy_offer : [];
  let html = renderPickFolders();
  if (PK.busy) {
    html += '<div class="omikuji busy"><div class="omikuji-box">くじを引いています…</div></div>';
  } else if (PK.error && PK.errorKey === pickKey()) {
    html += `<p class="warn">${esc(PK.error)}</p><button class="small" data-action="pick-retry">もう一度読む</button>`;
  } else if (!offer.length) {
    html += `<div class="omikuji">
        <div class="omikuji-box">今日の模写くじ</div>
        <button class="primary big" data-action="pick-draw" ${sel.length ? '' : 'disabled'}>引く</button>
        <p class="note">${sel.length ? '選んだフォルダから3枚出ます。まだ模写していない絵が先に出ます。' : '上で、引くフォルダを1つ以上選んでください。'}</p>
      </div>`;
  } else {
    const anim = PK.drawn;
    PK.drawn = false;
    const left = Math.max(0, Study.REROLLS_PER_DAY - (d.copy_rerolls || 0));
    const picked = offer.includes(d.copy_pick) ? d.copy_pick : '';
    html += `<div class="pick-grid">${offer.map((p, i) => {
      const group = Study.groupOf(copyRel(p));
      const meta = [group, Study.copied(S.studies, p) ? '模写したことがある' : ''].filter(Boolean).join('・');
      return `<button class="pick-tile ${p === picked ? 'picked' : ''} ${anim ? 'draw-in' : ''}" style="--i:${i}" data-action="pick-copy" data-path="${esc(p)}" title="お手本窓で開く">
          <img class="pick-thumb" data-thumb="${esc(p)}" alt="">
          <span class="pick-name">${esc(Study.fileName(p))}</span>
          <span class="pick-meta">${esc(meta || '　')}</span>
        </button>`;
    }).join('')}</div>`;
    html += `<div class="pick-actions">
        <button class="small primary" data-action="pick-random" title="3枚から1枚をお手本窓で開く">おまかせ</button>
        <button class="small" data-action="pick-reroll" ${left && sel.length ? '' : 'disabled'}>引き直す（今日あと${left}回）</button>
      </div>`;
    if (picked) {
      const pts = copyPointsFor(Study.groupOf(copyRel(picked)));
      html += `<p class="note">「${esc(Study.fileName(picked))}」を選びました。お手本窓で模写して、描けたら「重ねる」で比べて「ずれを記録」。${pts ? `<br><b>${esc(pts.artist)}</b>の絵で見るところ：${esc(pts.points)}` : ''}</p>`;
    } else {
      html += '<p class="note">気になる1枚を押すと、お手本窓で開きます。迷ったら「おまかせ」。引くフォルダを変えると、もう一度引けます。</p>';
    }
  }
  body.innerHTML = html;
  loadThumbs(body);
}

/** 候補の1枚を選んで、お手本窓で開く */
function pickCopy(path) {
  const d = today();
  if (!Array.isArray(d.copy_offer) || !d.copy_offer.includes(path)) return;
  d.copy_pick = path;
  save(true);
  renderPick();
  openReference({ mode: 'image', image: path });
}

/** 今日のくじを引く前に戻す（引き直しの回数はそのまま） */
function resetTodayOffer() {
  const d = today();
  d.copy_offer = [];
  d.copy_pick = '';
  PK.error = '';
}

/** 模写用フォルダを足す（足したフォルダは、引くフォルダにも入れる） */
function addCopyDir(dir) {
  if (!dir) return;
  const dirs = copyDirs();
  if (!dirs.some((d) => Study.sameDir(d, dir))) S.settings.copy_dirs = [...dirs, dir];
  if (!copySel().some((k) => Study.sameDir(k, dir))) {
    S.settings.copy_sel = [...copySel(), dir];
    resetTodayOffer();
  }
  PK.cache.delete(dir);
  save(true);
  renderPaths();
  renderPick();
}

/** 模写用フォルダを外す（中の絵や記録は消えない） */
function removeCopyDir(dir) {
  S.settings.copy_dirs = copyDirs().filter((d) => !Study.sameDir(d, dir));
  const before = copySel().length;
  S.settings.copy_sel = Study.copyFolders(S.settings).sel;
  if (S.settings.copy_sel.length !== before) resetTodayOffer();
  PK.cache.delete(dir);
  save(true);
  renderPaths();
  renderPick();
}

/** 引くフォルダのチェックを切り替える（引いたあとなら、引く前に戻す。回数には数えない） */
function toggleCopySel(key, on) {
  const rest = copySel().filter((k) => !Study.sameDir(k, key));
  S.settings.copy_sel = on ? [...rest, key] : rest;
  resetTodayOffer();
  save(true);
  renderPick();
}

// ---------- 見る力の練習（記憶で描く・ずれのくせ） ----------
/** 表示を許可した原画（何度も Rust に頼まないよう覚えておく） */
const allowedFiles = new Set();

/** 原画の小さな絵を出す（ファイルが無くなっていたら、そう書く） */
function loadThumbs(root) {
  for (const img of $$('img[data-thumb]', root)) {
    const path = img.dataset.thumb;
    const show = () => { img.src = Backend.fileSrc(path); };
    if (allowedFiles.has(path)) { show(); continue; }
    Backend.allowFile(path).then(() => { allowedFiles.add(path); show(); }).catch(() => {
      const span = document.createElement('span');
      span.className = 'thumb-missing';
      span.textContent = 'ファイルが見つかりません';
      img.replaceWith(span);
    });
  }
}

function lastLine(st) {
  const parts = [];
  if (st.last) parts.push(`前回 ${jpDate(st.last).replace(/^\d+年/, '')}`);
  parts.push(`模写${st.copies || 0}回・記憶${st.memories || 0}回`);
  return parts.join('　');
}

function focusHtml() {
  const f = Study.focus(S.mistakes, todayKey);
  if (!f) return '';
  const t = Study.tendencies(S.mistakes, todayKey);
  const c = t.items[0].count;
  return `<div class="focus-box"><div><b>今回のねらい：${esc(Study.TAG[f].label)}</b>
      <span class="muted">（直近30日の記録${t.total}回のうち${c}回）</span></div>
    <div>${esc(Study.TAG[f].tip)}</div></div>`;
}

function renderStudy() {
  const el = $('#study-body');
  const due = Study.due(S.studies, todayKey);
  let html = focusHtml();
  if (due.length) {
    html += `<div class="due-head">今日の描き直し（記憶で描く）　${due.length}枚</div><div class="due-list">${due.slice(0, 4).map((d) => `
      <div class="due-item">
        ${Backend.isTauri ? `<img class="due-thumb" data-thumb="${esc(d.path)}" alt="">` : ''}
        <div class="due-text"><b>${esc(d.name)}</b><span class="muted">${esc(lastLine(d))}${d.due < todayKey ? `　${esc(Study.whenLabel(d.due, todayKey))}` : ''}</span></div>
        <button class="small primary" data-action="memory-open" data-path="${esc(d.path)}">記憶で描く</button>
        <button class="small ghost" data-action="study-pause" data-path="${esc(d.path)}" title="この絵を予定から外す（記録の画面で戻せます）">外す</button>
      </div>`).join('')}</div>`;
    if (due.length > 4) html += `<p class="muted small-note">ほか${due.length - 4}枚（記録の画面の「記憶で描く予定」）</p>`;
  } else {
    const next = Study.scheduled(S.studies).find((st) => !st.paused && !st.learned && st.due);
    html += `<p class="note">${next
      ? `今日描き直す絵はありません。次は「${esc(next.name)}」を${esc(Study.whenLabel(next.due, todayKey))}。`
      : '模写のあと、お手本窓の「ずれを記録」で原画とのずれを記録すると、翌日からその絵を記憶で描く予定に入ります。'}</p>`;
  }
  html += `<p class="note">見て写すだけでなく、少し時間をおいて思い出して描くと、形が自分の手に残りやすくなります。</p>`;
  el.innerHTML = html;
  loadThumbs(el);
}

/** お手本窓で記録した、原画とのずれ（お手本窓から 'study:record' で届く） */
function onStudyRecord(p) {
  const kind = p.kind === 'memory' ? 'memory' : 'copy';
  const path = typeof p.path === 'string' ? p.path : null;
  const prevDue = path && S.studies[path] ? S.studies[path].due : '';
  const r = Study.record(S, { date: todayKey, kind, path, tags: p.tags, note: p.note, recall: p.recall });
  // 模写・記憶で描いたので、自由描きのチェックも付ける（描いた日に数える）
  today().checks.free = true;
  save(true);
  renderChecklist();
  renderStreak();
  renderStart();
  renderPick();
  renderStudy();
  if ($('#page-history').classList.contains('active')) renderHistory();
  let msg = 'ずれを記録しました';
  if (r.study) {
    const early = kind === 'memory' && prevDue && todayKey < prevDue && r.study.due === prevDue;
    msg = r.study.learned
      ? `記録しました。「${r.study.name}」は30日あけても描けたので、覚えたことにして予定から外します`
      : early
        ? `記録しました。予定の日より前なので、次の予定は${Study.whenLabel(r.study.due, todayKey)}のままです`
        : `記録しました。次にこの絵を記憶で描くのは${Study.whenLabel(r.study.due, todayKey)}です`;
  }
  Backend.notifyReference('study:recorded', { message: msg }).catch(() => {});
  toast(msg);
}

function setStudyPaused(path, on) {
  const st = S.studies[path];
  if (!st) return;
  st.paused = on;
  // 戻したときに期日が無ければ（覚えた絵など）、明日から描き直す
  if (!on && (st.learned || !st.due)) {
    st.learned = false;
    st.stage = 0;
    st.due = Study.addDaysKey(todayKey, 1);
  }
  save(true);
  renderStudy();
  if ($('#page-history').classList.contains('active')) renderHistory();
}

// ---------- レッスン一覧 ----------
function renderLessons() {
  const cur = currentLesson();
  $('#lesson-list').innerHTML = CURRICULUM.map((l) => {
    const done = lessonDone(l);
    const status = done ? '<span class="pill ok">完了</span>'
      : l === cur ? '<span class="pill now">いまここ</span>'
        : lessonStarted(l) ? '<span class="pill">進行中</span>'
          : l.optional ? '<span class="pill">任意</span>' : '';
    const exs = l.exercises.map((e) => {
      const fig = Examples.has(e.id) ? `<button class="small ghost ex-fig-btn" data-action="fig-open" data-fig="${esc(e.id)}">お手本の図</button>` : '';
      const learn = LEARN[e.id] ? `<button class="small ${learned(e.id) ? 'ghost' : ''}" data-action="learn-open" data-id="${esc(e.id)}">${learned(e.id) ? '要点を見直す' : '学ぶ'}</button>` : '';
      return `<div class="ex-row ex-auto ${isDone(e.id) ? 'on' : ''}">
        <div class="ex-text"><span class="ex-name">${esc(e.name)}</span>
          ${e.warmup ? '<span class="tag">ウォームアップ候補</span>' : ''}
          ${e.optional ? '<span class="tag">任意</span>' : ''}
          <span class="ex-desc">${esc(e.desc)}</span>
          ${exProgressHtml(e)}</div>
        <div class="ex-btns">${learn}${fig}</div>
      </div>`;
    }).join('');
    return `<div class="card lesson ${done ? 'is-done' : ''} ${l === cur ? 'is-current' : ''}">
      <div class="card-head">
        <h2>${esc(l.title)}　<span class="lesson-name">${esc(l.name)}</span> ${status}</h2>
        <button class="small" data-url="${esc(l.url)}">公式ページ</button>
      </div>
      <div class="effect"><span class="muted">キャラ絵への効き方：</span>${esc(l.effect)}</div>
      <div class="ex-list">${exs}</div>
    </div>`;
  }).join('');
}

// ---------- 作品 ----------
// armedDir … 表示の許可と監視が済んでいるフォルダ（起動時にフォルダが無かった場合などは null）
// filter … 種類、media … 'all' / 'paper'（スマホで撮った紙）/ 'pc'（それ以外）
const G = { items: [], filter: 'all', media: 'all', compare: [null, null], modalItem: null, armedDir: null };

/** 画像の URL。同じファイル名で書き出し直したときに古い画像が出ないよう、更新日時を付ける */
const artSrc = (item) => Backend.fileSrc(item.path, item.mtime);

/** フォルダの表示許可と監視を（やり直して）整える。失敗したらエラー文を返す */
async function armWatch(dir) {
  try {
    await Backend.setWatchDir(dir);
    G.armedDir = dir;
    return null;
  } catch (e) {
    G.armedDir = null;
    return String(e);
  }
}

/** 作品一覧を読み込む。rearm=true（「読み込み直す」）なら監視もやり直す */
let gallerySeq = 0;
let galleryShown = 0;
async function loadGallery(rearm = false) {
  // 読んでいる間にフォルダを変えた・読み直したときは、あとから届いた古い一覧を使わない
  const seq = ++gallerySeq;
  const dir = S.settings.watch_dir;
  const old = () => dir !== S.settings.watch_dir || seq < galleryShown;
  $('#watch-dir').textContent = dir || '未設定';
  if (!Backend.isTauri) {
    $('#gallery').innerHTML = '<div class="card empty">作品の一覧はアプリ版（Tauri）で使えます。</div>';
    FixedView.render();
    return;
  }
  if (!dir) {
    $('#gallery').innerHTML = '<div class="card empty">「フォルダを選ぶ」で、SAI2から画像を書き出しているフォルダを選んでください。</div>';
    FixedView.render();
    return;
  }
  const showError = (msg) => {
    G.items = [];
    G.compare = [null, null];
    $('#gallery-count').textContent = '';
    $('#gallery').innerHTML = `<div class="card empty">${esc(msg)}<br>外付けドライブなどの場合は、つないでから「読み込み直す」を押してください。</div>`;
    renderCompare();
    FixedView.render();
  };
  if (rearm || G.armedDir !== dir) {
    const err = await armWatch(dir);
    if (old()) return;
    if (err) { showError(err); return; }
  }
  try {
    const items = await Backend.scan(dir);
    if (old()) return;
    galleryShown = seq;
    G.items = items;
    // 消えたファイルを比較から外し、残ったものは最新の情報に差し替える
    G.compare = G.compare.map((c) => (c && G.items.find((i) => i.rel === c.rel)) || null);
  } catch (e) {
    if (!old()) showError(String(e));
    return;
  }
  renderGallery();
  readPapers(rearm).catch(() => {});
}

/** 作品の種類：自分で付けたもの。無ければ、項目ごとのキャンバスの名前から */
const kindOf = (item) => (S.artworks[item.rel] && S.artworks[item.rel].kind) || Study.kindFromName(item.rel);
const kindLabel = (k) => (ART_KINDS.find((x) => x.id === k) || ART_KINDS[0]).label;
/** 作品の画面で選んでいる種類と、紙かどうかに合う作品（新しい順） */
const filteredItems = () => G.items.filter((i) => (G.filter === 'all' || kindOf(i) === G.filter)
  && (G.media === 'all' || !!Study.paperOf(i.rel) === (G.media === 'paper')));

function renderGallery() {
  FixedView.render();
  const items = filteredItems();
  $('#gallery-count').textContent = `${items.length}枚`;
  if (!items.length) {
    $('#gallery').innerHTML = `<div class="card empty">${G.items.length ? '選んだ種類の作品はまだありません。' : '画像がまだありません。SAI2からPNGを書き出すと、ここに自動で出てきます。'}</div>`;
    renderCompare();
    return;
  }
  const groups = new Map();
  for (const i of items) {
    if (!groups.has(i.date)) groups.set(i.date, []);
    groups.get(i.date).push(i);
  }
  $('#gallery').innerHTML = [...groups].map(([date, list]) => `
    <div class="day-group">
      <h3>${esc(jpDate(date))}<span class="muted">　${list.length}枚</span></h3>
      <div class="thumbs">${list.map((i) => {
        const k = kindOf(i);
        const note = S.artworks[i.rel] && S.artworks[i.rel].note;
        return `<button class="thumb" data-action="open-art" data-rel="${esc(i.rel)}" title="${esc(i.rel)}">
          <img loading="lazy" src="${esc(artSrc(i))}" alt="">
          ${k ? `<span class="badge k-${k}">${esc(kindLabel(k))}</span>` : ''}
          ${Study.paperOf(i.rel) ? '<span class="badge paper">紙</span>' : ''}
          ${note ? '<span class="has-note">メモ</span>' : ''}
        </button>`;
      }).join('')}</div>
    </div>`).join('');
  renderCompare();
}

function renderCompare() {
  const el = $('#compare');
  const [a, b] = G.compare;
  if (!a && !b) { el.hidden = true; return; }
  el.hidden = false;
  const side = (i, slot) => i
    ? `<div class="cmp-side"><div class="cmp-head">${esc(jpDate(i.date))}<span class="muted">　${esc(i.rel)}</span></div>
        <img src="${esc(artSrc(i))}" alt=""></div>`
    : `<div class="cmp-side empty">作品を開いて「比べる（${slot ? '右' : '左'}）」を押してください</div>`;
  let gap = '';
  if (a && b) {
    const days = Math.round((parseKey(b.date) - parseKey(a.date)) / 86400000);
    gap = `<span class="muted">${Math.abs(days)}日の差</span>`;
  }
  el.innerHTML = `<div class="card-head"><h2>見比べる ${gap}</h2><button class="small ghost" data-action="clear-compare">閉じる</button></div>
    <div class="cmp">${side(a, 0)}${side(b, 1)}</div>`;
}

function compareMonth() {
  if (G.items.length < 2) { toast('比べるには作品が2枚以上必要です'); return; }
  const pool = filteredItems();
  if (pool.length < 2) { toast('この種類の作品が2枚以上必要です'); return; }
  const latest = pool[0]; // 新しい順に並んでいる
  const target = addDays(parseKey(latest.date), -30).getTime();
  const older = pool.filter((i) => i !== latest && i.date < latest.date);
  if (!older.length) { toast('最新の作品より前の日付の作品がまだありません'); return; }
  const best = older.reduce((x, y) => (Math.abs(parseKey(y.date) - target) < Math.abs(parseKey(x.date) - target) ? y : x));
  G.compare = [best, latest];
  renderCompare();
  $('#compare').scrollIntoView({ behavior: 'smooth' });
}

/** ガイド：1か月ごとに最初の絵と見比べる */
function compareFirst() {
  const pool = filteredItems();
  if (pool.length < 2) { toast('比べるには作品が2枚以上必要です'); return; }
  G.compare = [pool[pool.length - 1], pool[0]]; // 新しい順なので、最後が最初の絵
  renderCompare();
  $('#compare').scrollIntoView({ behavior: 'smooth' });
}

function openArt(rel) {
  const item = G.items.find((i) => i.rel === rel);
  if (!item) return;
  G.modalItem = item;
  const meta = S.artworks[rel] || { kind: '', note: '' };
  $('#modal-img').src = artSrc(item);
  const paper = Study.paperOf(rel);
  $('#modal-info').innerHTML = `${esc(jpDate(item.date))}${item.date_from_name ? '' : '（更新日時より）'}${paper ? `<br>紙 ${paper.n}枚目${paper.min ? `（この日は紙で ${paper.min}分）` : ''}` : ''}<br>${esc(item.rel)}`;
  $('#modal-kind').value = meta.kind || kindOf(item);
  $('#modal-note').value = meta.note || '';
  // 線の練習の絵だけ、線の上達の画面で開ける
  $('#modal [data-action="ck-open-art"]').hidden = !Check.practiceOf(item);
  $('#modal-fixed').innerHTML = FixedView.modalOptions(meta.fixed || '');
  $('#modal-fixed').value = meta.fixed || '';
  $('#modal').hidden = false;
}
function updateArtMeta() {
  const item = G.modalItem;
  if (!item) return;
  const kind = $('#modal-kind').value;
  const note = $('#modal-note').value.trim();
  const fixed = $('#modal-fixed').value;
  if (!kind && !note && !fixed) delete S.artworks[item.rel];
  else S.artworks[item.rel] = { kind, note, fixed };
  $('#modal [data-action="ck-open-art"]').hidden = !Check.practiceOf(item);
  save();
}
function closeModal() {
  $('#modal').hidden = true;
  G.modalItem = null;
  renderGallery();
}

async function pickDir() {
  if (!Backend.isTauri) { toast('アプリ版（Tauri）で使えます'); return; }
  const dir = await Backend.pickDir();
  if (!dir) return;
  const err = await armWatch(dir);
  if (err) { toast(err); return; }
  S.settings.watch_dir = dir;
  save(true);
  loadGallery();
}

// ---------- 記録 ----------
/** 記録の画面の「今週」（weekOff … 何週前を見ているか） */
let weekOff = 0;
let histGalleryLoading = false;

function renderWeek() {
  const monday = Habit.addDaysKey(Habit.weekStart(todayKey), -7 * weekOff);
  // 作品の数を数えるため、まだなら作品の一覧を読む
  if (Backend.isTauri && S.settings.watch_dir && !G.items.length && !histGalleryLoading) {
    histGalleryLoading = true;
    loadGallery().catch(() => {}).finally(() => {
      histGalleryLoading = false;
      if (G.items.length && $('#page-history').classList.contains('active')) { renderWeek(); renderCalendar(); }
    });
  }
  const s = Habit.weekSummary(S.days, monday, { items: G.items, kindOf, mistakes: S.mistakes, inkChecks: S.ink_checks });
  const wk = Habit.week(S.days, monday, goal());
  const md = (k) => { const d = parseKey(k); return `${d.getMonth() + 1}/${d.getDate()}`; };
  $('#week-title').textContent = weekOff === 0 ? '今週' : weekOff === 1 ? '先週' : `${md(s.keys[0])}〜${md(s.keys[6])}の週`;
  $('[data-action="week-next"]').disabled = weekOff === 0;
  $('[data-action="week-prev"]').disabled = Habit.firstDay(S.days) ? monday <= Habit.weekStart(Habit.firstDay(S.days)) : true;

  const diff = s.minutes - s.prevMinutes;
  const diffText = !s.prevMinutes && !s.minutes ? '' : diff === 0 ? '前の週と同じ' : `前の週より${diff > 0 ? '+' : '−'}${Math.abs(diff)}分`;
  const tiles = [
    ['描いた日', `${s.practicedDays}<small>/${wk.target}日</small>`, wk.achieved ? '目標を達成' : ''],
    ['描いた時間', `${s.minutes}<small>分</small>`, [s.paperMinutes ? `うち紙${s.paperMinutes}分` : '', diffText].filter(Boolean).join('・')],
    ['保存した絵', `${s.artTotal}<small>枚</small>`, ''],
  ].map(([k, v, sub]) => `<div class="stat"><div class="stat-v">${v}</div><div class="stat-k">${k}${sub ? `<br><span class="wk-sub">${esc(sub)}</span>` : ''}</div></div>`).join('');

  // 日ごとの描いた分（棒。タイマーと紙）。休み券の日・タイマーなしで描いた日は印だけ
  const W = 560, H = 150, L = 34, R = 8, TOP = 16, B = 24;
  const max = Math.max(30, ...s.perDay.map((p) => p.min));
  const nice = max <= 30 ? 30 : max <= 60 ? 60 : Math.ceil(max / 30) * 30;
  const band = (W - L - R) / 7;
  const bw = Math.min(28, band * 0.5);
  const y = (m) => TOP + (H - TOP - B) * (1 - m / nice);
  const DOW = ['月', '火', '水', '木', '金', '土', '日'];
  let g = '';
  for (const v of [0, nice / 2, nice]) {
    g += `<line class="wk-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="mc-axis" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  s.perDay.forEach((p, i) => {
    const cx = L + band * i + band / 2;
    const future = p.key > todayKey;
    const tip = `${md(p.key)}（${DOW[i]}）　${future ? 'これから' : [`タイマー${p.min - p.paper}分`, p.paper ? `紙${p.paper}分` : '', p.checks ? `チェック${p.checks}個` : '', p.rest ? '休み券' : ''].filter(Boolean).join('　')}`;
    let mark = '';
    if (p.min > 0) {
      const top = y(p.min), base = y(0), r = Math.min(4, (base - top) / 2);
      mark = `<path class="wk-bar" d="M${cx - bw / 2},${base} V${top + r} Q${cx - bw / 2},${top} ${cx - bw / 2 + r},${top} H${cx + bw / 2 - r} Q${cx + bw / 2},${top} ${cx + bw / 2},${top + r} V${base} Z"/>`;
      mark += `<text class="wk-val" x="${cx}" y="${top - 4}" text-anchor="middle">${p.min}</text>`;
    } else if (p.rest) {
      mark = `<text class="wk-val muted" x="${cx}" y="${y(0) - 5}" text-anchor="middle">休</text>`;
    } else if (p.practiced) {
      mark = `<circle class="wk-dot" cx="${cx}" cy="${y(0) - 6}" r="4"/>`;
    }
    g += `<g class="wk-day"><title>${esc(tip)}</title>
      <rect class="mc-hit" x="${cx - band / 2}" y="${TOP - 10}" width="${band}" height="${H - TOP - B + 10}"/>${mark}
      <text class="mc-axis ${p.key === todayKey ? 'wk-today' : ''}" x="${cx}" y="${H - 7}" text-anchor="middle">${DOW[i]} ${md(p.key)}</text></g>`;
  });
  const chart = `<svg class="wk-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="日ごとの描いた分">${g}</svg>`;

  const KIND_NAMES = { drill: '課題', free: '自由描き', warmup: 'ウォームアップ', copy: '模写', piece: '作品づくり', other: 'そのほか' };
  const did = [
    ...Object.entries(s.art).filter(([, n]) => n).map(([k, n]) => [`${KIND_NAMES[k]}の絵`, `${n}枚`]),
    ['模写（ずれを記録）', s.copies ? `${s.copies}回` : ''],
    ['記憶で描く', s.memories ? `${s.memories}回` : ''],
    ['線のうまさを測った絵', s.inkChecks ? `${s.inkChecks}枚` : ''],
    ['ジェスチャー', s.gestures ? `${s.gestures}枚` : ''],
    ['頭の角度ドリル', s.heads ? `${s.heads}こ` : ''],
    ['人体ドリル', s.figures ? `${s.figures}ポーズ` : ''],
    ['メニューを最後まで', s.sessions ? `${s.sessions}回` : ''],
  ].filter(([, v]) => v);
  $('#week-summary').innerHTML = `
    <div class="stats">${tiles}</div>
    ${chart}
    <p class="wk-legend muted">棒：描いた分（タイマーと紙。数字は分）。● 時間の記録が無い日（ジェスチャーなど）。休：休み券。</p>
    <div class="wk-did"><span class="muted">${weekOff === 0 ? '今週' : 'この週'}やったこと：</span>${did.length ? did.map(([k, v]) => `<span class="pill">${esc(k)} ${esc(v)}</span>`).join('') : '<span class="muted">まだありません</span>'}</div>`;
}

// ---------- カレンダー（1か月。calendar.js） ----------
const CAL = { y: 0, m: 0, sel: '' };
function calCtx() {
  return { items: G.items, kindOf, rested: Habit.rested };
}
function renderCalendar() {
  if (!CAL.y) { CAL.y = Number(todayKey.slice(0, 4)); CAL.m = Number(todayKey.slice(5, 7)); }
  if (!CAL.sel || CAL.sel > todayKey) CAL.sel = todayKey;
  const ctx = calCtx();
  const thisMonth = CAL.y === Number(todayKey.slice(0, 4)) && CAL.m === Number(todayKey.slice(5, 7));
  $('#cal-title').textContent = `${CAL.y}年${CAL.m}月`;
  $('[data-action="cal-next"]').disabled = thisMonth;
  const first = Habit.firstDay(S.days);
  $('[data-action="cal-prev"]').disabled = !first || `${CAL.y}-${String(CAL.m).padStart(2, '0')}` <= first.slice(0, 7);
  const sum = Calendar.monthSummary(S, CAL.y, CAL.m, todayKey, ctx);
  const tiles = [
    ['描いた日', `${sum.days}<small>日</small>`],
    ['描いた時間', Calendar.minText(sum.sec).replace('時間', '<small>時間</small>').replace(/分$/, '<small>分</small>')],
    ['完了した演習', `${sum.done}<small>こ</small>`],
    ['線のうまさを測った絵', `${sum.inks}<small>枚</small>`],
  ].map(([k, v]) => `<div class="stat"><div class="stat-v">${v}</div><div class="stat-k">${k}</div></div>`).join('');
  const DOW = ['月', '火', '水', '木', '金', '土', '日'];
  const grid = Calendar.monthGrid(CAL.y, CAL.m).map((wk) => wk.map((k) => Calendar.cellHtml(S, k, { todayKey, sel: CAL.sel, ctx })).join('')).join('');
  const names = {};
  for (const id of Object.keys(EX)) names[id] = { name: EX[id].name, unit: (EX[id].goal && EX[id].goal.unit) || '' };
  const inkText = (c) => `${c.name}：${Check.sumText(Skill.summary(c.items))}`;
  const kindNames = { drill: '課題の絵', free: '自由描き', warmup: 'ウォームアップ', copy: '模写', piece: '作品づくり', other: 'そのほか' };
  const inMonth = CAL.sel.slice(0, 7) === `${CAL.y}-${String(CAL.m).padStart(2, '0')}`;
  $('#calendar').innerHTML = `
    <div class="stats">${tiles}</div>
    <div class="cal-wrap">
      <div class="cal-grid">${DOW.map((d, i) => `<span class="cal-dow${i >= 5 ? ' we' : ''}">${d}</span>`).join('')}${grid}</div>
      <div class="cal-side">${inMonth ? Calendar.detailHtml(S, CAL.sel, { ctx, names, inkText, kindNames, todayKey }) : '<p class="muted">日付を押すと、その日にやったことが出ます。</p>'}</div>
    </div>
    <p class="wk-legend muted">色の濃さ：タイマーと紙で描いた分（1〜9分・10〜19分・20〜39分・40分以上）。完：演習を完了　学：要点を学んだ　測：線のうまさを測った　休：休み券</p>`;
}

function renderHistory() {
  renderWeek();
  // 作品の数をカレンダーにも出すので、読み終わったら描き直す（renderWeek が読み始める）
  renderCalendar();
  const activeDays = Object.keys(S.days).filter(activeDay);
  const sessions = Object.values(S.days).reduce((a, d) => a + (d.sessions || 0), 0);
  const gestures = Object.values(S.days).reduce((a, d) => a + (d.gestures || 0), 0);
  const sec = Habit.drawSeconds(S.days);
  const drawn = sec >= 3600 ? `${Math.floor(sec / 3600)}時間${Math.floor((sec % 3600) / 60)}分` : `${Math.floor(sec / 60)}分`;
  $('#stats').innerHTML = [
    ['週の目標の連続', `${Habit.weekStreak(S.days, todayKey, goal())}週`],
    ['最長', `${Habit.longestWeekStreak(S.days, todayKey, goal())}週`],
    ['練習した日', `${activeDays.length}日`],
    ['描いた時間', drawn],
    ['30分セッション', `${sessions}回`],
    ['250ボックス', `${S.box_count}個`],
    ['ジェスチャー', `${gestures}枚`],
    ['頭の角度ドリル', `${S.head_drills.length}こ`],
    ['人体ドリル', `${S.figure_drills.length}ポーズ`],
  ].map(([k, v]) => `<div class="stat"><div class="stat-v">${v}</div><div class="stat-k">${k}</div></div>`).join('');

  // 16週間ぶんのカレンダー（列＝週（月曜はじまり）、行＝曜日）。目標を達成した週には印を付ける
  const WEEKS = 16;
  const first = Habit.firstDay(S.days);
  const lastMonday = Habit.weekStart(todayKey);
  let cells = '';
  for (let i = WEEKS - 1; i >= 0; i--) {
    const monday = Habit.addDaysKey(lastMonday, -7 * i);
    const wk = Habit.week(S.days, monday, goal(), first);
    const counted = first && monday >= Habit.weekStart(first);
    cells += `<div class="hm-col"><span class="hm-goal ${counted && wk.achieved ? 'on' : ''}" title="${counted ? `${wk.done + wk.rest}/${wk.target}日` : ''}"></span>`;
    for (const k of wk.keys) {
      if (k > todayKey) { cells += '<i class="future"></i>'; continue; }
      const rec = S.days[k];
      const checks = rec ? Object.values(rec.checks || {}).filter(Boolean).length : 0;
      const n = Math.max(checks, Habit.practiced(rec) ? 1 : 0);
      const rest = Habit.rested(rec);
      const parts = [jpDate(k)];
      if (checks) parts.push(`チェック${checks}個`);
      if (rec && rec.draw_sec) parts.push(`タイマー${Math.round(rec.draw_sec / 60)}分`);
      if (rec && rec.paper && rec.paper.n) parts.push(`紙${rec.paper.n}枚${rec.paper.min ? `・${rec.paper.min}分` : ''}`);
      if (rec && rec.gestures) parts.push(`ジェスチャー${rec.gestures}枚`);
      if (rec && rec.heads) parts.push(`頭の角度ドリル${rec.heads}こ`);
      if (rec && rec.figures) parts.push(`人体ドリル${rec.figures}ポーズ`);
      if (rest) parts.push('休み券');
      if (rec && rec.mood_before && rec.mood_after) parts.push(`気分 ${rec.mood_before}→${rec.mood_after}`);
      const tip = parts.join('　') + (rec && rec.memo ? '\n' + rec.memo : '');
      cells += `<i class="l${n} ${rest ? 'rest' : ''} ${k === todayKey ? 'today' : ''}" title="${esc(tip)}"></i>`;
    }
    cells += '</div>';
  }
  const DOW = ['月', '火', '水', '木', '金', '土', '日'];
  $('#heatmap').innerHTML = `<div class="hm-days"><span class="hm-goal"></span>${DOW.map((d, i) => `<span>${i % 2 ? '' : d}</span>`).join('')}</div>${cells}`;
  renderMoodChart();
  renderMistakes();
  renderStudyList();
  renderHeadDrill();
  renderFigureDrill();
  Check.renderTrend();

  const memos = Object.entries(S.days).filter(([, d]) => d.memo).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  $('#memo-list').innerHTML = memos.length
    ? memos.map(([k, d]) => `<div class="memo-row"><span class="muted">${esc(jpDate(k))}</span><span>${esc(d.memo)}</span></div>`).join('')
    : '<p class="muted">まだメモがありません。「今日」の画面の一番下に書けます。</p>';
}

/**
 * 始める前と描いた後の気分（ダンベル型：同じ日の2つの点を線でつなぐ）。
 * 始める前＝白抜きの丸、描いた後＝塗りの丸。色だけで見分けなくてよいよう形も変える。
 */
function renderMoodChart() {
  const el = $('#mood-chart');
  const m = Habit.moodStats(S.days, 30);
  if (!m.n) {
    el.innerHTML = '<p class="muted">「始める」で気分を押し、終わったあとにもう一度押すと、ここに並びます。始める前に思っていたより、描いた後の方が気分が良いことが多い、というのを自分の記録で確かめるためのものです。</p>';
    return;
  }
  const W = 640, H = 190, L = 66, R = 14, TOP = 12, B = 26;
  const n = m.recent.length;
  const PAD = 14; // 端の点と日付が切れないよう、左右に少しあける
  const step = n > 1 ? Math.min(40, (W - L - R - PAD * 2) / (n - 1)) : 0;
  const x = (i) => L + PAD + i * step;
  const y = (v) => TOP + (5 - v) * ((H - TOP - B) / 4);
  let g = '';
  for (let v = 1; v <= 5; v++) {
    g += `<line class="mc-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="mc-axis" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v} ${MOODS[v - 1]}</text>`;
  }
  m.recent.forEach((p, i) => {
    const cx = x(i);
    const d = parseKey(p.key);
    const tip = `${d.getMonth() + 1}月${d.getDate()}日　始める前 ${p.before}（${MOODS[p.before - 1]}）→ 描いた後 ${p.after}（${MOODS[p.after - 1]}）`;
    g += `<g class="mc-day"><title>${esc(tip)}</title>
      <rect class="mc-hit" x="${cx - Math.max(step, 16) / 2}" y="${TOP - 8}" width="${Math.max(step, 16)}" height="${H - TOP - B + 16}"/>
      ${p.before !== p.after ? `<line class="mc-link" x1="${cx}" x2="${cx}" y1="${y(p.before)}" y2="${y(p.after)}"/>` : ''}
      <circle class="mc-before" cx="${cx}" cy="${y(p.before)}" r="${p.before === p.after ? 8 : 5}"/>
      <circle class="mc-after" cx="${cx}" cy="${y(p.after)}" r="5"/></g>`;
  });
  const label = (i) => { const d = parseKey(m.recent[i].key); return `${d.getMonth() + 1}/${d.getDate()}`; };
  g += `<text class="mc-axis" x="${x(0)}" y="${H - 6}" text-anchor="middle">${label(0)}</text>`;
  if (n > 1) g += `<text class="mc-axis" x="${x(n - 1)}" y="${H - 6}" text-anchor="middle">${label(n - 1)}</text>`;
  el.innerHTML = `
    <div class="mc-head">
      <div class="mc-num"><span class="muted">始める前の平均</span><b>${m.before.toFixed(1)}</b></div>
      <div class="mc-arrow">→</div>
      <div class="mc-num"><span class="muted">描いた後の平均</span><b>${m.after.toFixed(1)}</b></div>
      <div class="mc-num"><span class="muted">描いた後の方が良かった日</span><b>${m.better}<small>/${m.n}日</small></b></div>
    </div>
    <div class="mc-legend"><span><svg width="14" height="14"><circle class="mc-before" cx="7" cy="7" r="5"/></svg>始める前</span>
      <span><svg width="14" height="14"><circle class="mc-after" cx="7" cy="7" r="5"/></svg>描いた後</span>
      <span class="muted">（新しい${n}日。点にマウスを乗せると日付と値）</span></div>
    <svg class="mood-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="始める前と描いた後の気分。平均 ${m.before.toFixed(1)} から ${m.after.toFixed(1)}">${g}</svg>`;
}

/** ずれやすいところ（直近30日、多い順の横棒）と、最近の記録 */
function renderMistakes() {
  const t = Study.tendencies(S.mistakes, todayKey);
  const chart = $('#mistake-chart');
  if (!S.mistakes.length) {
    chart.innerHTML = '<p class="muted">模写や記憶で描いたあと、お手本窓の「ずれを記録」で原画とのずれを選ぶと、ここに多い順に並びます。いちばん多いものが「今回のねらい」になります。</p>';
    $('#mistake-list').innerHTML = '';
    return;
  }
  const recent = S.mistakes.filter((m) => m.date >= Study.addDaysKey(todayKey, -29) && m.date <= todayKey);
  const copies = recent.filter((m) => m.kind !== 'memory').length;
  const head = `<p class="note">直近30日の記録 ${t.total}回（模写${copies}回・記憶${t.total - copies}回）で、選んだずれの回数</p>`;
  if (!t.items.length) {
    chart.innerHTML = head + '<p class="muted">直近30日は、ずれを選んだ記録がありません。</p>';
  } else {
    const items = t.items.slice(0, 8);
    const max = Math.max(...items.map((i) => i.count));
    chart.innerHTML = head + `<div class="mbar-chart" role="list">${items.map((i) => `
      <div class="mbar" role="listitem" title="${esc(`${i.label}：${i.count}回（直近30日の記録${t.total}回のうち）\n${Study.TAG[i.id].tip}`)}">
        <span class="mbar-label">${esc(i.label)}</span>
        <span class="mbar-track"><span class="mbar-fill" style="width:${(i.count / max) * 100}%"></span></span>
        <span class="mbar-v">${i.count}回</span>
      </div>`).join('')}</div>`
      + (t.items.length > 8 ? `<p class="muted small-note">ほか${t.items.length - 8}種類</p>` : '');
  }
  // 最近の記録（新しい順に15件）
  const rows = S.mistakes.map((m, i) => ({ m, i })).slice(-15).reverse();
  $('#mistake-list').innerHTML = `<h3>最近の記録</h3>${rows.map(({ m, i }) => {
    const name = m.study ? (S.studies[m.study] && S.studies[m.study].name) || Study.fileName(m.study) : '（ファイルなし）';
    const recall = m.kind === 'memory' ? (Study.RECALL.find((r) => r.v === m.recall) || {}).label : '';
    const tags = (m.tags || []).filter((x) => Study.TAG[x]).map((x) => `<span class="mtag">${esc(Study.TAG[x].label)}</span>`).join('');
    return `<div class="mrow">
      <span class="muted mrow-date">${esc(jpDate(m.date).replace(/^\d+年/, ''))}</span>
      <span class="mkind ${m.kind === 'memory' ? 'mem' : ''}">${m.kind === 'memory' ? '記憶' : '模写'}</span>
      <span class="mrow-main"><b>${esc(name)}</b>${recall ? `<span class="muted">　${esc(recall)}</span>` : ''}
        <span class="mtags">${tags || '<span class="muted">ずれの選択なし</span>'}</span>
        ${m.note ? `<span class="mnote">${esc(m.note)}</span>` : ''}</span>
      <button class="link small muted" data-action="mistake-del" data-idx="${i}">消す</button>
    </div>`;
  }).join('')}`;
}

/** 記憶で描く予定の一覧 */
function renderStudyList() {
  const el = $('#study-list');
  const list = Study.scheduled(S.studies);
  if (!list.length) {
    el.innerHTML = '<p class="muted">まだありません。</p>';
    return;
  }
  el.innerHTML = list.slice(0, 40).map((st) => {
    const status = st.paused ? '予定から外した'
      : st.learned ? '覚えた'
        : st.due ? `次は${Study.whenLabel(st.due, todayKey)}${st.due > todayKey && Study.whenLabel(st.due, todayKey).endsWith('後') ? `（${jpDate(st.due).replace(/^\d+年/, '')}）` : ''}` : '予定なし';
    const canDraw = Backend.isTauri && !st.paused;
    return `<div class="srow ${st.paused || st.learned ? 'off' : ''} ${st.due && st.due <= todayKey && !st.paused && !st.learned ? 'due' : ''}">
      ${Backend.isTauri ? `<img class="due-thumb" data-thumb="${esc(st.path)}" alt="">` : ''}
      <span class="srow-main"><b>${esc(st.name)}</b><span class="muted">${esc(lastLine(st))}</span></span>
      <span class="srow-status">${esc(status)}</span>
      ${canDraw ? `<button class="small" data-action="memory-open" data-path="${esc(st.path)}">記憶で描く</button>` : ''}
      <button class="small ghost" data-action="${st.paused ? 'study-resume' : 'study-pause'}" data-path="${esc(st.path)}">${st.paused ? '戻す' : '外す'}</button>
    </div>`;
  }).join('') + (list.length > 40 ? `<p class="muted small-note">ほか${list.length - 40}枚</p>` : '');
  loadThumbs(el);
}

// ---------- スマホ版とつなぐ（sync.js） ----------
/** 紙の絵で見つけた練習を記録に入れて、知らせる。items … 作品フォルダの一覧 */
function takePapers(items) {
  if (loadFailed) return;
  const changed = Sync.takePapers(items, kindOf, todayKey, dayRecord);
  if (!changed.length) return;
  save();
  const big = changed.filter((c) => c.big);
  if (big.length) {
    const sum = (f) => big.reduce((a, c) => a + c[f], 0);
    const what = `${sum('n')}枚${sum('min') ? `・${sum('min')}分` : ''}`;
    toast(`紙の練習を記録に入れました：${big.length === 1 ? `${jpDate(big[0].key)}　${what}` : `${big.length}日分（${what}）`}`);
  }
  renderStreak();
  if (timerIdle()) { renderStart(); renderChecklist(); }
  if ($('#page-history').classList.contains('active')) renderHistory();
}
let papersBusy = false;
let papersAgain = false;
/** 作品フォルダの紙の絵を探す（作品の画面を開いていないとき用。描いている間はしない）。tell … 読めないところがあったら知らせる */
async function readPapers(tell = false) {
  if (!Backend.isTauri || !S.settings.watch_dir || loadFailed || T.running) return;
  if (papersBusy) { papersAgain = true; return; }
  papersBusy = true;
  do {
    papersAgain = false;
    const dir = S.settings.watch_dir;
    // 一部でも読めなかったときは、足りない一覧で記録を減らさないよう、何もしない
    const items = await Backend.scanPapers(dir).catch((e) => { if (tell) toast(`紙の記録は変えていません。${e}`); return null; });
    if (items && dir === S.settings.watch_dir) takePapers(items);
  } while (papersAgain);
  papersBusy = false;
}

/** 描いている間に、スマホ用の進み具合を書き直す間隔（時間が増えるたびに書かない） */
const NOTE_EVERY = 5 * 60000;
const PN = { body: '', at: 0, path: '', error: '' };
/** スマホ用の進み具合を、作品フォルダに書く（設定でオンのとき。中身が同じなら何もしない） */
async function writePhoneNote() {
  const dir = S.settings.watch_dir;
  if (!S.settings.phone_note || !dir || !Backend.isTauri || loadFailed) return;
  if (T.running && Date.now() - PN.at < NOTE_EVERY) return;
  const cur = currentExercise();
  const note = Sync.phoneNote(S, { exercises: ALL_EX, task: cur ? cur.id : '', today: todayKey, now: Date.now() });
  const body = JSON.stringify([dir, { ...note, at: 0 }]);
  if (body === PN.body) return;
  PN.body = body;
  PN.at = Date.now();
  try {
    PN.path = await Backend.writePhoneNote(dir, JSON.stringify(note, null, 1));
    PN.error = '';
  } catch (e) {
    PN.body = ''; // 次の保存のときに、もう一度書く
    PN.error = String(e);
  }
  if ($('#page-settings').classList.contains('active')) renderPhoneNote();
}
function renderPhoneNote() {
  const on = S.settings.phone_note;
  $('#set-phone-note').checked = on;
  const el = $('#phone-note-state');
  el.textContent = !on ? '' : !S.settings.watch_dir ? '作品の画面で、先にフォルダを選んでください' : PN.error ? `書けませんでした（${PN.error}）` : PN.path || '書いています…';
  el.hidden = !on;
  el.classList.toggle('danger-text', on && (!S.settings.watch_dir || !!PN.error));
}

// ---------- 設定 ----------
function renderSettings() {
  const s = S.settings;
  renderMonitors();
  $('#set-auto').checked = s.auto_advance;
  $('#set-sound').checked = s.sound;
  $('#set-ontop').checked = s.always_on_top;
  $('#set-goal').value = Habit.clampGoal(s.weekly_target);
  $('#set-minmin').value = s.min_minutes;
  $('#set-rem-on').checked = s.reminder_on;
  $('#set-rem-time').value = s.reminder_time || '21:00';
  if (document.activeElement !== $('#set-rem-cue')) $('#set-rem-cue').value = s.reminder_cue || '';
  $('#set-mini-start').checked = s.session_mini;
  renderPhoneNote();
  renderPaths();
  for (const id of ['#set-rem-time', '#set-rem-cue', '#set-autostart']) $(id).disabled = !s.reminder_on;
  Backend.getAutostart().then((on) => { $('#set-autostart').checked = on; }).catch(() => {});
}

function renderPaths() {
  $('#sai2-exe').textContent = S.settings.sai2_exe || '未設定';
  $('#copy-dirs').innerHTML = copyDirs().length
    ? copyDirs().map((d) => `<div class="folder-row"><span class="path">${esc(d)}</span><button class="small ghost" data-action="remove-copy-dir" data-dir="${esc(d)}">外す</button></div>`).join('')
    : '<p class="muted">未設定</p>';
  $('#canvas-template').textContent = S.settings.canvas_template || 'なし（白紙のキャンバスを作る）';
  $('#canvas-dir').textContent = S.settings.canvas_dir || 'ピクチャ\\お絵描き練習（既定）';
  $('#set-canvas-auto').checked = S.settings.canvas_auto;
  $('#set-canvas-size').value = S.settings.canvas_size || 'a4l';
  $('#set-auto-save').checked = S.settings.auto_save;
  $('#set-canvas-per-item').checked = S.settings.canvas_per_item;
}

function onSettingsChange() {
  const num = (id, def) => {
    const v = parseInt($(id).value, 10);
    return Number.isFinite(v) && v > 0 ? Math.min(v, 240) : def;
  };
  const s = S.settings;
  s.auto_advance = $('#set-auto').checked;
  s.canvas_auto = $('#set-canvas-auto').checked;
  s.canvas_size = $('#set-canvas-size').value;
  s.auto_save = $('#set-auto-save').checked;
  s.canvas_per_item = $('#set-canvas-per-item').checked;
  s.sound = $('#set-sound').checked;
  s.weekly_target = Habit.clampGoal($('#set-goal').value);
  const mm = parseInt($('#set-minmin').value, 10);
  s.min_minutes = Number.isFinite(mm) ? Math.min(30, Math.max(1, mm)) : 2;
  s.reminder_time = /^\d{2}:\d{2}$/.test($('#set-rem-time').value) ? $('#set-rem-time').value : (s.reminder_time || '21:00');
  s.reminder_cue = $('#set-rem-cue').value.trim().slice(0, 60);
  s.session_mini = $('#set-mini-start').checked;
  s.phone_note = $('#set-phone-note').checked;
  const remOn = $('#set-rem-on').checked;
  if (remOn !== s.reminder_on) {
    s.reminder_on = remOn;
    // 自動起動はお知らせのためのもの。お知らせをやめたら自動起動もやめる
    if (!remOn) Backend.setAutostart(false).catch(() => {});
  }
  const ontop = $('#set-ontop').checked;
  if (ontop !== s.always_on_top) {
    s.always_on_top = ontop;
    Backend.setAlwaysOnTop(ontop).catch(() => {});
  }
  save();
  renderSettings();
  renderStreak();
  renderChecklist();
}

// ---------- ミニ表示 ----------
let windowBeforeMini = null;
async function toggleMini() {
  const on = !document.body.classList.contains('mini');
  if (on) {
    showTab('today');
    windowBeforeMini = await Backend.getWindowState().catch(() => null);
    document.body.classList.add('mini');
    await Backend.setAlwaysOnTop(true).catch(() => {});
    await Backend.setSize(300, 200).catch(() => {});
  } else {
    document.body.classList.remove('mini');
    await Backend.setAlwaysOnTop(S.settings.always_on_top).catch(() => {});
    if (windowBeforeMini) await Backend.restoreWindowState(windowBeforeMini).catch(() => {});
  }
}

// ---------- 窓を置く画面 ----------
let geomTimer = 0;
/** 最大化する前の大きさ（最大化したまま終えても、戻したときの大きさを覚えておく） */
let normalSize = null;
function rememberMainWindow() {
  clearTimeout(geomTimer);
  geomTimer = setTimeout(async () => {
    // ミニ表示の大きさは覚えない（ミニ表示から戻すと、元の大きさに戻る）
    if (document.body.classList.contains('mini')) return;
    const st = await Backend.getWindowState().catch(() => null);
    if (!st || st.minimized) return;
    if (!st.maximized) normalSize = { w: st.w, h: st.h };
    const size = st.maximized ? normalSize || { w: 1100, h: 760 } : st;
    Backend.saveMainGeom({ x: Math.round(st.x), y: Math.round(st.y), w: size.w, h: size.h, maximized: st.maximized }).catch(() => {});
    if ($('#page-settings').classList.contains('active')) renderMonitors();
  }, 700);
}

/** 設定：画面の一覧と「この画面に出す」 */
async function renderMonitors() {
  const el = $('#monitor-list');
  if (!el) return;
  if (!Backend.isTauri) { el.innerHTML = ''; return; }
  const list = await Backend.monitors().catch(() => []);
  monitorsCache = list;
  if (list.length < 2) {
    el.innerHTML = '<p class="note">いま見つかる画面は1つです。液タブと別の画面をつなぐと、ここで選べます。</p>';
    return;
  }
  const pri = list.find((m) => m.primary) || list[0];
  // メインの画面から見た向き（中心どうしで比べる。上に2枚並んでいれば「左上」「右上」）
  const where = (m) => {
    if (m.primary) return 'メインの画面';
    const dx = m.x + m.w / 2 - (pri.x + pri.w / 2), dy = m.y + m.h / 2 - (pri.y + pri.h / 2);
    const h = dx < -pri.w / 4 ? '左' : dx > pri.w / 4 ? '右' : '';
    const v = dy < -pri.h / 2 ? '上' : dy > pri.h / 2 ? '下' : '';
    return `メインの${h + v || '近く'}`;
  };
  el.innerHTML = `<div class="monitor-title">このアプリを出す画面</div>` + list.map((m, i) => `
    <div class="monitor ${m.current ? 'current' : ''}">
      <span><b>${monitorName(m, i)}</b> ${m.w}×${m.h}・${where(m)}${m.scale !== 1 ? `・拡大${Math.round(m.scale * 100)}%` : ''}${m.current ? ' <span class="pill">いまここ</span>' : ''}</span>
      ${m.current ? '' : `<button class="small" data-action="to-monitor" data-i="${i}">この画面に出す</button>`}
    </div>`).join('') + '<p class="note">液タブではない画面を選んでください。押すと、その画面いっぱいに広げます。</p>';
}
let monitorsCache = [];
/** Windows の「ディスプレイ」の番号（\\.\DISPLAY2 → ディスプレイ2）。分からなければ並び順 */
function monitorName(m, i) {
  const n = /DISPLAY(\d+)/i.exec(m.name || '');
  return n ? `ディスプレイ${n[1]}` : `画面${i + 1}`;
}

// ---------- お手本窓 ----------
async function openReference(req) {
  try {
    // 今回のねらい（ずれやすいところ）も一緒に渡す
    await Backend.openReference({ ...req, focus: Study.focus(S.mistakes, todayKey) });
  } catch (e) {
    toast(String(e));
  }
}

function applyRefThrough(on) {
  document.body.classList.toggle('ref-through', on);
  $('#ref-through-pill').hidden = !on;
  $('#ref-through-off').hidden = !on;
}

/** お手本窓のジェスチャーが終わったら、その日の記録に足す */
function onGestureFinished({ count }) {
  const n = Math.max(0, Math.min(500, Math.floor(Number(count) || 0)));
  if (!n) return;
  const d = today();
  d.gestures = (d.gestures || 0) + n;
  save();
  renderGestureToday();
  renderStreak();
  renderStart();
  if ($('#page-history').classList.contains('active')) renderHistory();
}

/** お手本窓の頭の角度ドリルで、1つ答え合わせした（'headdrill:record' で届く） */
function onHeadDrill(p) {
  const r = HeadDrill.cleanRecord(p, todayKey);
  if (!r) return;
  S.head_drills.push(r);
  if (S.head_drills.length > 5000) S.head_drills.splice(0, S.head_drills.length - 5000);
  const d = today();
  d.heads = (d.heads || 0) + 1;
  save();
  renderGestureToday();
  renderStreak();
  renderStart();
  if ($('#page-history').classList.contains('active')) renderHistory();
}

/** お手本窓の人体ドリルで、1つ答え合わせした（'figure:record' で届く） */
function onFigureDrill(p) {
  const r = Figure.cleanRecord(p, todayKey);
  if (!r) return;
  S.figure_drills.push(r);
  if (S.figure_drills.length > 5000) S.figure_drills.splice(0, S.figure_drills.length - 5000);
  const d = today();
  d.figures = (d.figures || 0) + 1;
  save();
  renderGestureToday();
  renderStreak();
  renderStart();
  if ($('#page-history').classList.contains('active')) renderHistory();
}

/** 記録の画面：人体ドリルのポーズの種類ごと・ポーズごとの数と点、多いずれ */
function renderFigureDrill() {
  const el = $('#figure-stats');
  if (!el) return;
  const all = S.figure_drills;
  if (!all.length) {
    el.innerHTML = '<p class="muted">お手本窓の「人体」→「ドリル」で描いて答え合わせすると、ポーズの種類ごとの点がここに並びます。</p>';
    return;
  }
  const s = Figure.summary(all.slice(-300));
  const pct = (avg) => `${Math.round((avg / 2) * 100)}%`;
  const line = (p) => `<tr><th>${esc(p.label)}</th><td>${p.n}回</td><td><span class="fg-bar"><i style="width:${Math.round((p.avg / 2) * 100)}%"></i></span> ${pct(p.avg)}</td></tr>`;
  const tags = s.tags.slice(0, 3).map((t) => `<li><b>${esc(t.label)}</b>（${t.n}回）：${esc(t.tip)}</li>`).join('');
  el.innerHTML = `<p class="note">ぜんぶで${all.length}ポーズ。点は「合っていた」を100%、「少しずれた」を50%として、最近の300ポーズで出しています。</p>
    <table class="fg-table">${s.kinds.map(line).join('')}</table>
    <details><summary>ポーズごとに見る（${s.poses.length}種類）</summary><table class="fg-table">${s.poses.map(line).join('')}</table></details>${tags ? `<h3>多いずれ</h3><ul class="hd-tips">${tags}</ul>` : ''}`;
}

/** 記録の画面：頭の角度ドリルの向きごとの点・苦手な向き・多いずれ */
function renderHeadDrill() {
  const el = $('#headdrill-stats');
  if (!el) return;
  const all = S.head_drills;
  if (!all.length) {
    el.innerHTML = '<p class="muted">お手本窓の「頭ドリル」で描いて答え合わせすると、向きごとの点がここに並びます。苦手な向きほど、お題に出やすくなります。</p>';
    return;
  }
  const since = Study.addDaysKey(todayKey, -29);
  const recent = all.filter((r) => r.date >= since);
  const rs = HeadDrill.summary(recent);
  const s = HeadDrill.summary(all.slice(-300));
  const pct = (avg) => `${Math.round((avg / 2) * 100)}%`;
  const cell = (key) => {
    const g = s.grid[key];
    if (!g) return '<td class="hd-none">—</td>';
    const a = g.avg / 2;
    return `<td style="background:rgba(47,95,158,${(0.1 + a * 0.55).toFixed(2)});color:${a > 0.6 ? '#fff' : 'inherit'}"
      title="${esc(`${HeadDrill.bucketLabel(key)}：${g.n}回、点 ${pct(g.avg)}`)}">${pct(g.avg)}<small>${g.n}</small></td>`;
  };
  const table = `<table class="hd-grid"><thead><tr><th></th>${HeadDrill.YAW_KEYS.map((k) => `<th>${esc(HeadDrill.YAW_LABEL[k]).replace('・', '<br>')}</th>`).join('')}</tr></thead>
    <tbody>${HeadDrill.PITCH_KEYS.map((p) => `<tr><th>${HeadDrill.PITCH_LABEL[p]}</th>${HeadDrill.YAW_KEYS.map((y) => cell(`${y}:${p}`)).join('')}</tr>`).join('')}</tbody></table>`;
  const weak = s.weak.length ? `<p class="hd-weak">苦手な向き：${s.weak.map((w) => `<b>${esc(w.label)}</b>（${pct(w.avg)}）`).join('、')}　← お題に出やすくなっています</p>` : '';
  const tags = s.tags.slice(0, 3).map((t) => `<li><b>${esc(t.label)}</b>（${t.n}回）：${esc(t.tip)}</li>`).join('');
  el.innerHTML = `<p class="note">ぜんぶで${all.length}こ。直近30日は${rs.n}こ${rs.n ? `（点 ${pct(rs.avg)}）` : ''}。点は「合っていた」を100%、「少しずれた」を50%として、最近の300こで出しています。</p>
    <div class="hd-wrap">${table}</div>${weak}${tags ? `<h3>多いずれ</h3><ul class="hd-tips">${tags}</ul>` : ''}`;
}

// ---------- タブ ----------
function showTab(name) {
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${name}`));
  if (name === 'today') renderToday();
  if (name === 'lessons') renderLessons();
  if (name === 'gallery') { loadGallery(); PiecesView.refresh(); }
  if (name === 'check') Check.onShow();
  if (name === 'history') renderHistory();
  if (name === 'settings') renderSettings();
  if (typeof Model3DTab !== 'undefined') Model3DTab.onTab(name);
}

// ---------- 操作 ----------
document.addEventListener('click', (ev) => {
  const urlBtn = ev.target.closest('[data-url]');
  if (urlBtn) {
    Backend.openUrl(urlBtn.dataset.url).catch((e) => toast('開けませんでした：' + e));
    return;
  }
  const tab = ev.target.closest('.tab');
  if (tab) { showTab(tab.dataset.tab); return; }
  if (ev.target.id === 'modal') { closeModal(); return; }
  if (ev.target.id === 'fig-modal') { closeFig(); return; }

  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  switch (btn.dataset.action) {
    case 'timer-start': startPause(); break;
    case 'timer-skip': if (!T.finished) finishPhase(false); break;
    case 'timer-reset': resetTimer(); break;
    case 'reroll':
      drawWarmup();
      if (timerIdle()) resetTimer();
      renderStart();
      break;
    case 'plan-min':
      T.total = Plan.clampMin(btn.dataset.min);
      S.settings.plan_min = T.total;
      T.more = false;
      save();
      if (timerIdle()) resetTimer();
      renderStart();
      break;
    case 'more':
      // 「もう少し描く」：選んだ時間で、ウォームアップなしのメニューを始める
      T.more = true;
      T.total = Plan.clampMin(btn.dataset.min);
      resetTimer();
      startSession(-1);
      break;
    case 'fig-open': openFig(btn.dataset.fig); break;
    case 'fig-close': closeFig(); break;
    case 'to-monitor': {
      const m = monitorsCache[Number(btn.dataset.i)];
      if (m) Backend.moveToMonitor(m).then(() => setTimeout(renderMonitors, 400)).catch((e) => toast('移せませんでした：' + e));
      break;
    }
    case 'go-lessons': showTab('lessons'); break;
    case 'go-pick':
      $('#more-tools').open = true;
      $('#pick-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
      break;
    case 'learn-open': openLearn(btn.dataset.id); break;
    case 'learn-close': closeLearn(); break;
    case 'learn-check': checkLearn(); break;
    case 'count-now': {
      const id = btn.dataset.id;
      btn.disabled = true;
      autoSave();
      setTimeout(() => countDrill(id, T.dayKey || todayKey, true).finally(() => { btn.disabled = false; }), 2500);
      break;
    }
    case 'ex-adj':
      Progress.adjust(S, btn.dataset.id, Number(btn.dataset.n));
      progressChanged();
      break;
    case 'pick-dir': pickDir(); break;
    case 'rescan': loadGallery(true); break;
    case 'compare-month': compareMonth(); break;
    case 'compare-first': compareFirst(); break;
    case 'clear-compare': G.compare = [null, null]; renderCompare(); break;
    case 'week-prev': weekOff++; renderWeek(); break;
    case 'cal-prev': case 'cal-next': {
      const n = Calendar.shift(CAL.y, CAL.m, btn.dataset.action === 'cal-prev' ? -1 : 1);
      CAL.y = n.y; CAL.m = n.m;
      renderCalendar();
      break;
    }
    case 'cal-day': CAL.sel = btn.dataset.key; renderCalendar(); break;
    case 'week-next': weekOff = Math.max(0, weekOff - 1); renderWeek(); break;
    case 'pc-compare': {
      const a = G.items.find((i) => i.rel === btn.dataset.a);
      const b = G.items.find((i) => i.rel === btn.dataset.b);
      if (!a || !b) break;
      G.compare = [a, b];
      showTab('gallery');
      renderCompare();
      $('#compare').scrollIntoView({ behavior: 'smooth' });
      break;
    }
    case 'open-art': openArt(btn.dataset.rel); break;
    case 'set-compare':
      G.compare[Number(btn.dataset.slot)] = G.modalItem;
      closeModal();
      $('#compare').scrollIntoView({ behavior: 'smooth' });
      break;
    case 'close-modal': closeModal(); break;
    case 'test-sound': ensureAudio(); chime('next'); break;
    case 'mini': toggleMini(); break;
    case 'ref-open':
      openReference({ mode: btn.dataset.mode, guide: btn.dataset.guide || null });
      break;
    // ---- 見る力の練習 ----
    case 'memory-open':
      openReference({ mode: 'memory', image: btn.dataset.path });
      break;
    case 'pick-copy': pickCopy(btn.dataset.path); break;
    case 'pick-random': {
      const o = today().copy_offer || [];
      if (o.length) pickCopy(o[Math.floor(Math.random() * o.length)]);
      break;
    }
    case 'pick-draw': makeTodayOffer(false); break;
    case 'pick-reroll': makeTodayOffer(true); break;
    case 'pick-retry':
      PK.error = '';
      PK.cache.clear();
      renderPick();
      break;
    case 'add-copy-dir':
      if (!Backend.isTauri) { toast('アプリ版（Tauri）で使えます'); break; }
      Backend.pickDir('模写したい絵を集めたフォルダ').then((dir) => addCopyDir(dir)).catch((e) => toast(String(e)));
      break;
    case 'remove-copy-dir': removeCopyDir(btn.dataset.dir); break;
    case 'study-pause': setStudyPaused(btn.dataset.path, true); break;
    case 'study-resume': setStudyPaused(btn.dataset.path, false); break;
    case 'mistake-del':
      // 押し間違いで消さないよう、2回押して消す
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.textContent = 'もう一度押すと消えます';
        setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = '消す'; } }, 3000);
        break;
      }
      S.mistakes.splice(Number(btn.dataset.idx), 1);
      save(true);
      renderHistory();
      renderStudy();
      break;
    case 'ref-open-art':
      if (G.modalItem) openReference({ mode: 'image', image: G.modalItem.path });
      break;
    case 'ref-through-off':
      Backend.setClickThrough(false).catch((e) => toast(String(e)));
      break;
    // ---- 続けるための仕組み ----
    case 'start': startSession(Number(btn.dataset.mood) || 0); break;
    case 'end-today': endToday(); break;
    case 'mood-after':
      dayRecord(reviewKey()).mood_after = Number(btn.dataset.mood);
      save(true);
      renderStart();
      break;
    case 'mood-after-redo':
      dayRecord(reviewKey()).mood_after = 0;
      save();
      renderStart();
      break;
    case 'rest-use':
      if (!useTicket()) toast(Habit.practiced(today()) ? '今日はもう描いたので、休み券はいりません' : '今週の休み券はもう使いました');
      break;
    case 'review-close':
      doneDay = null;
      renderStart();
      break;
    case 'rest-undo':
      today().rest = false;
      save(true);
      renderStreak();
      renderStart();
      break;
    case 'show-all':
      showAll = !showAll;
      renderStart();
      break;
    case 'fx-show':
      showTab('today');
      if (!showAll && document.body.classList.contains('pre-start')) { showAll = true; renderStart(); }
      $('#more-tools').open = true;
      $('#fixed-today').scrollIntoView({ behavior: 'smooth', block: 'start' });
      break;
    case 'go-reminder':
      showTab('settings');
      $('#reminder-card').scrollIntoView({ block: 'start' });
      break;
    case 'nudge-off':
      localStorage.setItem('oekaki-nudge-off', '1');
      renderStart();
      break;
    case 'preview-reminder':
      writeNow().then(() => Backend.previewReminder()).catch((e) => toast(String(e)));
      break;
    case 'pick-sai2':
      Backend.pickFile('SAI2 の実行ファイル（sai2.exe）', 'SAI2', ['exe']).then((p) => {
        if (!p) return;
        S.settings.sai2_exe = p;
        save(true);
        renderPaths();
      }).catch((e) => toast(String(e)));
      break;
    case 'detect-sai2':
      Backend.detectSai2().then((p) => {
        if (!p) { toast('見つかりませんでした。「選ぶ」で sai2.exe を選んでください'); return; }
        S.settings.sai2_exe = p;
        save(true);
        renderPaths();
        toast('SAI2 が見つかりました');
      }).catch((e) => toast(String(e)));
      break;
    case 'pick-canvas':
      Backend.pickFile('練習用キャンバスのひな形', 'SAI2 のキャンバス', ['sai2', 'sai', 'psd']).then((p) => {
        if (!p) return;
        if (/(^|[\\/])oekaki_\d{4}-\d{2}-\d{2}\.[^\\/]+$/.test(p)) {
          toast('日付の付いたキャンバスではなく、白紙のひな形を選んでください');
          return;
        }
        S.settings.canvas_template = p;
        save(true);
        renderPaths();
      }).catch((e) => toast(String(e)));
      break;
    case 'pick-canvas-dir':
      Backend.pickDir('白紙のキャンバスを作るフォルダ').then((p) => {
        if (!p) return;
        S.settings.canvas_dir = p;
        save(true);
        renderPaths();
      }).catch((e) => toast(String(e)));
      break;
    case 'reset-canvas-dir':
      S.settings.canvas_dir = null;
      save(true);
      renderPaths();
      break;
    case 'try-sai2':
      writeNow().then(() => Backend.startDrawing(currentPart() || 'warmup')).then((r) => afterSai2Start(r)).catch((e) => toast('SAI2 を開けませんでした：' + e));
      break;
    case 'clear-canvas':
      S.settings.canvas_template = null;
      save(true);
      renderPaths();
      break;
  }
});

document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.dataset && t.dataset.copySel != null) {
    toggleCopySel(t.dataset.copySel, t.checked);
    return;
  }
  if (t.dataset.check) {
    today().checks[t.dataset.check] = t.checked;
    save();
    renderChecklist();
    renderStreak();
    renderStart();
  } else if (t.id === 'plan-free') {
    T.mode = t.checked ? 'free' : 'normal';
    if (timerIdle()) resetTimer();
    renderStart();
  } else if (t.id === 'kind-filter') {
    G.filter = t.value;
    renderGallery();
  } else if (t.id === 'media-filter') {
    G.media = t.value;
    renderGallery();
  } else if (t.id === 'modal-kind') {
    updateArtMeta();
  } else if (t.id === 'modal-fixed') {
    updateArtMeta();
    save(true);
    FixedView.render();
  } else if (t.id === 'memo' || t.id === 'modal-note') {
    // 入力欄から離れたら、待たずにすぐ保存する
    save(true);
  } else if (t.id === 'set-autostart') {
    Backend.setAutostart(t.checked)
      .then((on) => { t.checked = on; })
      .catch((e) => { t.checked = !t.checked; toast(String(e)); });
  } else if (t.id === 'next-input') {
    save(true);
  } else if (t.closest('#page-settings')) {
    onSettingsChange();
  }
});

document.addEventListener('input', (ev) => {
  if (ev.target.id === 'memo') {
    const d = today();
    d.memo = ev.target.value;
    const has = d.memo.trim().length > 0;
    if (d.checks.memo !== has) {
      d.checks.memo = has;
      renderChecklist();
      renderStreak();
      renderStart();
    }
    save();
  } else if (ev.target.id === 'modal-note') {
    updateArtMeta();
  } else if (ev.target.id === 'next-input') {
    dayRecord(reviewKey()).next = ev.target.value.slice(0, 100);
    save();
  } else if (ev.target.id === 'set-rem-cue') {
    // 入力したまま窓を閉じても残るよう、打つたびに覚える
    S.settings.reminder_cue = ev.target.value.trim().slice(0, 60);
    save();
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('#fig-modal').hidden) { closeFig(); return; }
  if (ev.key === 'Escape' && !$('#learn-modal').hidden) { closeLearn(); return; }
  if (ev.key === 'Escape' && !$('#modal').hidden) closeModal();
});

// ---------- 起動 ----------
async function init() {
  Check.bind();
  FixedView.bind();
  PiecesView.bind();
  RelocateView.bind();
  try {
    S = normalize(await Backend.load());
  } catch (e) {
    // 空の記録で元のファイルを上書きしないよう、保存を止めて知らせる
    S = defaultState();
    loadFailed = true;
    const banner = $('#banner');
    banner.textContent = `記録を読めなかったため、このあいだは保存しません（${e}）。ほかのアプリが記録ファイルを開いていないか確かめて、アプリを起動し直してください。`;
    banner.hidden = false;
  }
  const opts = () => ART_KINDS.map((k) => `<option value="${k.id}">${esc(k.label)}</option>`).join('');
  $('#kind-filter').innerHTML = '<option value="all">すべて</option>' + opts();
  $('#modal-kind').innerHTML = opts();

  // 土曜は「全部自由描き」を最初から選んでおく（変えてもよい）
  T.mode = defaultMode();
  T.total = Plan.clampMin(S.settings.plan_min);
  resetTimer();
  renderToday();
  if (S.settings.always_on_top) Backend.setAlwaysOnTop(true).catch(() => {});
  // 前回のフォルダの表示許可と監視を始めておく（失敗しても作品画面で再挑戦する）
  if (S.settings.watch_dir) armWatch(S.settings.watch_dir).then(() => setTimeout(() => readPapers().catch(() => {}).then(countPastWarmups).catch(() => {}).then(measurePast).catch(() => {}), 3000));
  // パソコンを起動した直後は、Google ドライブがまだつながっていないことがある。つながるまで1分ごとに試す
  setInterval(() => {
    const dir = S.settings.watch_dir;
    if (!Backend.isTauri || !dir || G.armedDir === dir || loadFailed || RelocateView.busy()) return;
    armWatch(dir).then((err) => { if (!err) readPapers().catch(() => {}); });
  }, 60000);
  writePhoneNote().catch(() => {});
  Backend.onArtworksChanged(() => {
    if ($('#page-gallery').classList.contains('active')) { loadGallery(); PiecesView.refresh(); }
    // 描き終えたあとのカードは、保存した絵が出たら並べ直す
    else if (doneDay && timerIdle()) loadGallery().then(() => renderStart(), () => {});
    else readPapers().catch(() => {}); // スマホで撮った紙が届いたかもしれない
  }).catch(() => {});
  // お手本窓
  Backend.onRefThrough(applyRefThrough).catch(() => {});
  Backend.onGestureFinished(onGestureFinished).catch(() => {});
  Backend.onStudyRecord(onStudyRecord).catch(() => {});
  Backend.onHeadDrill(onHeadDrill).catch(() => {});
  Backend.onFigureDrill(onFigureDrill).catch(() => {});
  Backend.getClickThrough().then(applyRefThrough).catch(() => {});
  Backend.shortcutStatus().then((msg) => {
    if (!msg) return;
    $('#shortcut-error').textContent = msg + ' 透過の解除は、この画面の「クリック透過を解除」でもできます。';
    $('#shortcut-error').hidden = false;
  }).catch(() => {});
  // お知らせの小窓から
  Backend.onHabitStart(({ mood }) => startSession(Number(mood) || 0)).catch(() => {});
  Backend.onHabitRest(() => {
    // 休み券があれば使う。無ければ「今日はもうお知らせしない」だけ
    if (!useTicket()) {
      today().quiet = true;
      save(true);
    }
  }).catch(() => {});
  // トレイの「終了」：保存してから終える
  Backend.onAppQuit(async () => {
    stopRunning();
    await writeAll();
    Backend.quit().catch(() => {});
  }).catch(() => {});
  // SAI2 の場所が未設定なら、よくある場所から探しておく（「始める」ですぐ開けるように）
  if (!S.settings.sai2_exe && !loadFailed) {
    Backend.detectSai2().then((p) => {
      if (!p || S.settings.sai2_exe) return;
      S.settings.sai2_exe = p;
      save(true);
      if ($('#page-settings').classList.contains('active')) renderPaths();
    }).catch(() => {});
  }
  // 窓を動かしたら、その画面と位置を覚える（次の起動で同じところに出す）
  Backend.onMovedResized(rememberMainWindow).catch(() => {});
  // 窓を閉じるとき、保存待ちの変更を書いてから閉じる。
  // お知らせをオンにしている間は、閉じずに隠して、タスクトレイで待つ
  Backend.onCloseRequested(async (ev) => {
    const toTray = S.settings.reminder_on && !loadFailed && (await Backend.trayOk().catch(() => false));
    // 窓が見えなくなるので、タイマーは一時停止しておく（描いていない時間を数えないように）
    if (toTray && T.running) startPause();
    flushDrawTime();
    await writeAll();
    if (toTray) {
      ev.preventDefault();
      await Backend.hide().catch(() => {});
    }
  }).catch(() => {});
}

init();
