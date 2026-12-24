// 紙で練習するときの計算（paper.js）のテスト
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Paper = require('../src/paper.js');
const Plan = require('../src/plan.js');
const Examples = require('../src/examples.js');
const Demo = require('../src/demo.js');
const Session = require('../src/session.js');
const Habit = require('../src/habit.js');
const { LEARN, LEARN_COMMON } = require('../src/knowledge.js');

// curriculum.js はブラウザ用なので、読み込んで中の定数を取り出す
const src = fs.readFileSync(path.join(__dirname, '../src/curriculum.js'), 'utf8');
const { CURRICULUM, FREE_PLAN, FREE_BASIC, WARMUP_FALLBACK } = new Function(`${src}\nreturn { CURRICULUM, FREE_PLAN, FREE_BASIC, WARMUP_FALLBACK };`)();
const ALL = CURRICULUM.flatMap((l) => l.exercises);
const state = (task) => ({ task, days: {}, scans: [], ex_progress: {}, settings: {} });
const DAY = '2026-12-24';
const session = (got, freeTitle = '分析模写') => ({
  day: DAY, items: [{ key: 'warmup' }, { key: 'warmup' }, { key: 'drill' }, { key: 'free', freeTitle }], got: got.map((m) => m * 60000),
});

test('スマホに出す文に、SAI2 や PC 版だけの言葉が残っていない', () => {
  const all = [];
  const walk = (v) => { if (typeof v === 'string') all.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk([LEARN, LEARN_COMMON, CURRICULUM.map((l) => l.exercises), Object.values(FREE_PLAN), FREE_BASIC]);
  for (const e of ALL) walk(Plan.build({ total: 30, warmups: ALL.filter((x) => x.warmup).slice(0, 2), task: { ...e, lessonTitle: 'レッスン', learned: true, drawing: !!e.goal }, free: FREE_PLAN[1] }));
  walk(Plan.build({ total: 30, task: null }));
  for (const id of Examples.ids()) walk(Examples.notes(id));
  for (const id of Demo.ids()) walk(Demo.script(id).steps.map((s) => s.cap));
  const bad = all.map(Paper.text).filter((t) => /SAI2|お手本窓|手ぶれ|Ctrl|取り消|拡大回転|自動で数え|液タブ|キャンバス|チェック|ドリル/.test(t));
  assert.deepStrictEqual(bad, []);
  assert.ok(all.some((t) => /SAI2/.test(t)), '元の文が変わって、置き換えるものが無くなっている');
});

test('今の課題より前を終えたものとして、ウォームアップの候補を出す', () => {
  const S = state('l1-ghosted-planes');
  assert.deepStrictEqual(Paper.doneIds(S, ALL), ['l0-read', 'l1-superimposed', 'l1-ghosted-lines']);
  assert.deepStrictEqual(Paper.warmups(S, ALL, WARMUP_FALLBACK), ['l1-superimposed', 'l1-ghosted-lines']);
  // 始めたばかりなら、まだたどり着いていない演習は出さない
  assert.deepStrictEqual(Paper.warmups(state('l0-read'), ALL, WARMUP_FALLBACK), []);
  assert.deepStrictEqual(Paper.warmups(state('l1-superimposed'), ALL, WARMUP_FALLBACK), ['l1-superimposed']);
});

test('次の課題は、任意の演習を飛ばす。知らない id なら最初の演習', () => {
  assert.strictEqual(Paper.nextTask(state('l1-ghosted-planes'), ALL).id, 'l1-ellipse-tables');
  assert.strictEqual(Paper.nextTask(state('l2-organic-intersections'), ALL).id, 'l3-leaves');
  assert.strictEqual(Paper.nextTask(state(ALL[ALL.length - 1].id), ALL), null);
  assert.strictEqual(Paper.current(state('無い'), ALL).id, 'l0-read');
  assert.ok(!Paper.doneIds(state('l3-leaves'), ALL).includes('c25t-done'));
});

test('スキャンの名前：日付・種類・何枚目・その日の合計', () => {
  const S = state('l1-ghosted-planes');
  Paper.day(S, DAY).draw_sec = 30 * 60 + 59;
  const [a] = Paper.addScans(S, ['a.jpg'], DAY, session([0, 0, 10, 0]));
  assert.strictEqual(Paper.nameOf(S, a), 'oekaki_2026-12-24_課題_紙1_計30分.jpg');
  // タイマーを使っていない日は、分を付けない
  assert.strictEqual(Paper.fileName({ day: DAY, kind: 'copy', n: 2 }, 0), 'oekaki_2026-12-24_模写_紙2.jpg');
});

test('PC 版が読む日付の形になっている（artworks.rs は名前の中の日付を読む）', () => {
  for (const k of Paper.KINDS) assert.match(Paper.fileName({ day: DAY, kind: k.id, n: 1 }, 5), /^oekaki_\d{4}-\d{2}-\d{2}_(ウォームアップ|課題|自由描き|模写)_紙\d+_計\d+分\.jpg$/);
});

test('何枚か撮ると、描いたのに紙が無い種類から順に入る', () => {
  const S = state('l1-ghosted-planes');
  const s = session([3, 2, 10, 15]);
  assert.deepStrictEqual(Paper.addScans(S, ['a', 'b', 'c', 'd'], DAY, s).map((x) => [x.n, x.kind]), [[1, 'warmup'], [2, 'drill'], [3, 'copy'], [4, 'copy']]);
  // 同じ画像は二度入れない
  assert.deepStrictEqual(Paper.addScans(S, ['d'], DAY, s), []);
  // ほかの日のメニューは見ない
  assert.strictEqual(Paper.addScans(S, ['e'], '2026-12-25', s)[0].kind, 'drill');
  assert.deepStrictEqual(Paper.drawnKinds(session([3, 0, 0.5, 5], '頭部の立体'), DAY), ['warmup', 'free']);
});

test('消した紙や、日を変えた紙の番号は使い直さない', () => {
  const S = state('l1-ghosted-planes');
  const s = session([3, 2, 10, 15]);
  const [a, b] = Paper.addScans(S, ['a', 'b'], DAY, s);
  S.scans = S.scans.filter((x) => x !== b);
  assert.strictEqual(Paper.addScans(S, ['c'], DAY, s)[0].n, 3);
  Paper.moveScan(S, a, '2026-12-23');
  assert.deepStrictEqual([a.day, a.n], ['2026-12-23', 1]);
  Paper.moveScan(S, a, '2026-12-23');
  assert.strictEqual(a.n, 1);
});

test('スマホの写しは、保存してから7日で消してよい。保存していない紙は残す', () => {
  const S = state('l1-ghosted-planes');
  S.scans = [{ file: 'a', saved: '2026-12-24' }, { file: 'b', saved: '2026-12-25' }, { file: 'c', saved: '' }];
  assert.deepStrictEqual(Paper.expired(S, '2026-12-31').map((x) => x.file), ['a']);
  assert.deepStrictEqual(Paper.unsaved(S).map((x) => x.file), ['c']);
});

test('描いた時間は、何度入れても二重に足さない。日付をまたいでも始めた日に付く', () => {
  const S = state('l1-ghosted-planes');
  const s = Session.create([{ key: 'warmup', kind: 'warmup', exId: 'l1-superimposed', min: 5 }, { key: 'drill', kind: 'drawabox', exId: 'l1-ghosted-planes', min: 10 }, { key: 'free', kind: 'free', min: 15 }], DAY);
  for (let i = 0; i < 7; i++) {
    Session.advance(s, 61500);
    Paper.record(S, s);
    Paper.record(S, s);
  }
  const d = S.days[DAY];
  assert.strictEqual(d.draw_sec, 430); // 61.5秒 × 7
  assert.strictEqual(d.drill_sec['l1-ghosted-planes'], 130);
  assert.strictEqual(S.ex_progress['l1-ghosted-planes'].sec, 130);
  assert.deepStrictEqual([d.checks.warmup, d.checks.drill, d.ok, d.sessions], [true, false, true, 0]);
  Session.advance(s, 30 * 60000);
  Paper.record(S, s);
  Paper.record(S, s);
  assert.deepStrictEqual([d.draw_sec, d.sessions, d.checks.free], [1800, 1, true]);
  // 同じ日の2回目は足す
  const s2 = Session.create([{ key: 'free', kind: 'free', min: 10 }], DAY);
  Session.advance(s2, 10 * 60000);
  Paper.record(S, JSON.parse(JSON.stringify(s2)));
  assert.strictEqual(Paper.minutes(S, DAY), 40);
  assert.ok(Habit.practiced(d));
});

test('2分に届かないうちは、描いた日に数えない', () => {
  const S = state('l1-ghosted-planes');
  const s = Session.create([{ key: 'free', kind: 'free', min: 10 }], DAY);
  Session.advance(s, 119 * 1000);
  Paper.record(S, s);
  assert.ok(!Habit.practiced(S.days[DAY]));
  Session.advance(s, 1000);
  Paper.record(S, s);
  assert.ok(Habit.practiced(S.days[DAY]));
});
