// PC 版とスマホ版の記録をつなぐ計算（sync.js）のテスト
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Sync = require('../src/sync.js');
const Paper = require('../src/paper.js');
const Study = require('../src/study.js');
const Habit = require('../src/habit.js');
const Calendar = require('../src/calendar.js');

const src = fs.readFileSync(path.join(__dirname, '../src/curriculum.js'), 'utf8');
const ALL = new Function(`${src}\nreturn CURRICULUM;`)().flatMap((l) => l.exercises);
const TODAY = '2026-12-24'; // 木曜
const art = (rel, date = (/\d{4}-\d{2}-\d{2}/.exec(rel) || [''])[0], from = true) => ({ rel, date, date_from_name: from });
const pc = () => {
  const S = { days: {}, artworks: {} };
  const rec = (k) => (S.days[k] ||= { checks: { warmup: false, drill: false, free: false, memo: false }, draw_sec: 0, paper: { n: 0, min: 0, kinds: [] } });
  const kindOf = (i) => (S.artworks[i.rel] && S.artworks[i.rel].kind) || Study.kindFromName(i.rel);
  return { S, rec, take: (items, today = TODAY) => Sync.takePapers(items, kindOf, today, rec) };
};
const SCANS = [
  art('oekaki_2026-12-24_ウォームアップ_紙1_計10分.jpg'), art('oekaki_2026-12-24_課題_紙2_計30分.jpg'), art('sub/oekaki_2026-12-24_模写_紙3_計30分.jpg'),
  art('oekaki_2026-12-23_自由描き_紙1.jpg'),
];

test('紙の絵から、描いた日・種類・枚数・分が記録に入る', () => {
  const { S, take } = pc();
  S.days[TODAY] = undefined;
  assert.deepStrictEqual(take(SCANS), [{ key: '2026-12-23', n: 1, min: 0, big: true }, { key: TODAY, n: 3, min: 30, big: true }]);
  assert.deepStrictEqual(S.days[TODAY].paper, { n: 3, min: 30, kinds: ['copy', 'drill', 'warmup'] });
  assert.deepStrictEqual(S.days[TODAY].checks, { warmup: true, drill: true, free: true, memo: false });
  assert.deepStrictEqual(S.days['2026-12-23'].paper, { n: 1, min: 0, kinds: ['free'] });
  assert.ok(Habit.practiced(S.days['2026-12-23']), '時間が無くても、描いた日');
});

test('同じフォルダを何度読んでも、分と枚数が変わらない', () => {
  const { S, rec, take } = pc();
  rec(TODAY).draw_sec = 600;
  take(SCANS);
  const once = JSON.stringify(S.days);
  for (let i = 0; i < 5; i++) assert.deepStrictEqual(take([...SCANS].reverse()), []);
  assert.strictEqual(JSON.stringify(S.days), once);
  assert.strictEqual(Habit.secOf(S.days[TODAY]), 600 + 1800);
  // 同じ紙を2回保存したもの（Drive が (1) を付ける）は増えない。描き足して撮った紙で、合計が置き換わる
  take([...SCANS, art('oekaki_2026-12-24_課題_紙2_計30分 (1).jpg')]);
  assert.strictEqual(JSON.stringify(S.days), once);
  assert.deepStrictEqual(take([...SCANS, art('oekaki_2026-12-24_課題_紙4_計55分.jpg')]), [{ key: TODAY, n: 4, min: 55, big: true }]);
  assert.strictEqual(Habit.secOf(S.days[TODAY]), 600 + 3300);
});

test('自分で外したチェックは付け直さず、種類を直したら新しい種類にだけ付く', () => {
  const { S, take } = pc();
  take(SCANS);
  S.days[TODAY].checks.drill = false;
  take(SCANS);
  assert.strictEqual(S.days[TODAY].checks.drill, false);
  // 自由描きだった紙を、PC で「課題」に直した
  S.artworks['oekaki_2026-12-23_自由描き_紙1.jpg'] = { kind: 'drill' };
  assert.deepStrictEqual(take(SCANS), [{ key: '2026-12-23', n: 1, min: 0, big: false }]);
  assert.strictEqual(S.days['2026-12-23'].checks.drill, true);
});

test('紙でない絵・これからの日付・名前に日付が無いものは数えず、絵が無くなった日はそのまま', () => {
  const { S, take } = pc();
  assert.deepStrictEqual(take([art('oekaki_2026-12-24_課題.psd'), art('ねこ_2026-12-24.png'), art('oekaki_作品_oekaki_2026-12-24_課題_紙1.jpg'),
    art('oekaki_2026-12-25_課題_紙1_計30分.jpg'), art('oekaki_2026-13-45_課題_紙1_計30分.jpg', '2026-12-24', false), null]), []);
  assert.deepStrictEqual(S.days, {});
  take(SCANS);
  const before = JSON.stringify(S.days);
  take([]);
  assert.strictEqual(JSON.stringify(S.days), before);
});

test('スマホで付けた名前から、同じ分数が PC に入る', () => {
  const phone = { task: 'l0-read', days: {}, scans: [], ex_progress: {}, settings: {} };
  Paper.day(phone, TODAY).draw_sec = 47 * 60 + 12;
  Paper.addScans(phone, ['a.jpg', 'b.jpg'], TODAY, null);
  phone.scans[1].kind = 'copy';
  const { S, take } = pc();
  take(phone.scans.map((x) => art(Paper.nameOf(phone, x))));
  assert.deepStrictEqual(S.days[TODAY].paper, { n: 2, min: 47, kinds: ['copy', 'drill'] });
});

test('週のまとめとカレンダーに、紙の時間が入る', () => {
  const { S, rec, take } = pc();
  rec(TODAY).draw_sec = 1200;
  take(SCANS);
  const w = Habit.weekSummary(S.days, '2026-12-21');
  assert.deepStrictEqual([w.minutes, w.paperMinutes, w.practicedDays], [50, 30, 2]);
  const i = Calendar.dayInfo(S, TODAY);
  assert.deepStrictEqual([i.sec, i.paper.n, Calendar.level(i)], [3000, 3, 4]);
  assert.ok(Calendar.dayInfo(S, '2026-12-23').drew);
});

// ---------- PC → スマホ ----------
const pcState = () => ({
  days: {
    '2026-12-22': { checks: { drill: true }, memo: 'ひみつのメモ', mood_before: 1, next: 'ひみつの1枚' },
    '2026-12-23': { rest: true }, '2026-10-01': { ok: true },
  },
  settings: { weekly_target: 4, copy_dirs: ['G:\\マイドライブ\\模写\\', 'C:\\Users\\himitsu\\絵'] },
  completed: [],
  ex_progress: { 'l0-read': { learned: true }, 'l1-superimposed': { sec: 600 } },
  studies: {
    'G:\\マイドライブ\\模写\\矢野 茜\\ねこ.png': { name: 'ねこ.png', due: '2026-12-24' },
    'C:\\Users\\himitsu\\デスクトップ\\いぬ.png': { name: 'いぬ.png', due: '2026-12-26' },
    'C:\\Users\\himitsu\\絵\\先.png': { name: '先.png', due: '2027-03-01' },
    'C:\\Users\\himitsu\\絵\\休み.png': { name: '休み.png', due: '2026-12-24', paused: true },
  },
});
const note = (over = {}) => ({ ...Sync.phoneNote(pcState(), { exercises: ALL, task: 'l1-superimposed', today: TODAY, now: 1000 }), ...over });
const phone = (over = {}) => ({ task: 'l0-read', task_set: false, days: {}, ex_progress: {}, scans: [], settings: {}, pc: null, ...over });

test('スマホ用の進み具合に、メモ・気分・PC の中の場所を書かない', () => {
  const n = note();
  assert.ok(!/ひみつ|himitsu|mood|memo"|G:|C:/.test(JSON.stringify(n)), JSON.stringify(n));
  assert.deepStrictEqual(n.memory, [{ rel: '模写/矢野 茜/ねこ.png', due: '2026-12-24' }, { rel: 'いぬ.png', due: '2026-12-26' }]);
  assert.deepStrictEqual([n.done, n.drawn, n.rest, n.goal, n.first], [['l0-read'], ['2026-12-22'], ['2026-12-23'], 4, '2026-10-01']);
  assert.deepStrictEqual(n.ex, { 'l1-superimposed': { sec: 600, count: 0 } });
});

test('書いたものを、そのまま読める。ちがうファイルや途中のファイルは、わけを付けて断る', () => {
  const { kind, version, ...rest } = note();
  assert.deepStrictEqual(Sync.readNote('\uFEFF' + JSON.stringify(note()), ALL), rest);
  for (const t of ['', 'こわれた', '{"kind":"oekaki-pc-progress","ver', '[]', 'null', '{"task":"c250-boxes"}']) assert.throws(() => Sync.readNote(t, ALL), /ではないようです/);
  assert.throws(() => Sync.readNote(JSON.stringify(note({ version: 99 })), ALL), /新しく/);
  const odd = Sync.readNote(JSON.stringify(note({ task: '<b>', done: ['x', 'l0-read', 3], ex: { x: {}, 'l0-read': null, 'c250-boxes': { sec: -5, count: 'a' } }, drawn: ['a', '2026-12-01'], memory: [{}, null], goal: 99, rest: 'x', at: null })), ALL);
  assert.deepStrictEqual(odd, { at: 0, task: '', done: ['l0-read'], ex: { 'c250-boxes': { sec: 0, count: 0 } }, goal: 7, first: '2026-10-01', drawn: ['2026-12-01'], rest: [], memory: [] });
});

test('課題は、PC 版が先のときだけ合わせる。何度読んでも同じ', () => {
  const read = (over) => Sync.readNote(JSON.stringify(note(over)), ALL);
  const S = phone();
  assert.strictEqual(Sync.takeNote(S, read(), ALL), true);
  assert.deepStrictEqual([S.task, S.task_set], ['l1-superimposed', true]);
  assert.strictEqual(Sync.takeNote(S, read(), ALL), false);
  // スマホで先へ進めた分は戻さない
  S.task = 'l1-ghosted-planes';
  assert.strictEqual(Sync.takeNote(S, read({ task: 'l1-ghosted-lines' }), ALL), false);
  assert.strictEqual(S.task, 'l1-ghosted-planes');
  assert.ok(Sync.ahead(S, ALL) < 0);
  // PC では全部終えていて、今の課題が無い
  assert.strictEqual(Sync.takeNote(S, read({ task: '' }), ALL), false);
  assert.strictEqual(Sync.ahead(S, ALL), 0);
});

test('PC で終えた演習は、スマホでも終えたものになる。演習の時間は合わせて数える', () => {
  const S = phone({ task: 'l1-superimposed', task_set: true, ex_progress: { 'l1-superimposed': { sec: 300 } } });
  Sync.takeNote(S, Sync.readNote(JSON.stringify(note({ done: ['l0-read', 'l1-ghosted-lines'] })), ALL), ALL);
  assert.deepStrictEqual(Paper.doneIds(S, ALL), ['l0-read', 'l1-ghosted-lines']);
  assert.notStrictEqual(Paper.nextTask(S, ALL).id, 'l1-ghosted-lines');
  assert.deepStrictEqual(Sync.total(S, 'l1-superimposed'), { sec: 900, count: 0, paper: 300 });
  assert.deepStrictEqual(Sync.total(phone(), 'l1-superimposed'), { sec: 0, count: 0, paper: 0 });
});

test('今週の日数は、PC と紙を合わせ、同じ日は1日', () => {
  const S = phone({ pc: Sync.readNote(JSON.stringify(note()), ALL) });
  S.days = { '2026-12-22': { ok: true }, '2026-12-24': { ok: true } };
  const w = Sync.week(S, TODAY);
  assert.deepStrictEqual([w.done, w.rest, w.target, w.achieved], [2, 1, 4, false]);
  S.days['2026-12-23'] = { ok: true }; // 休み券の日に、紙で描いた
  assert.deepStrictEqual([Sync.week(S, TODAY).done, Sync.week(S, TODAY).rest], [3, 0]);
  assert.strictEqual(Object.keys(S.days).length, 3, '元の記録は変えない');
  assert.deepStrictEqual(Sync.memoryDue(S, TODAY).map((m) => m.rel), ['模写/矢野 茜/ねこ.png']);
  assert.deepStrictEqual(Sync.memoryDue(phone(), TODAY), []);
});

test('ファイルの名前が、Rust 側と同じ', () => {
  const rs = fs.readFileSync(path.join(__dirname, '../src-tauri/src/phone_note.rs'), 'utf8');
  assert.ok(rs.includes(`FILE: &str = "${Sync.FILE}"`));
});

test('紙の絵が一度読めなくなってまた出てきても、外したチェックを付け直さない', () => {
  const { S, take } = pc();
  take(SCANS);
  const before = JSON.stringify(S.days[TODAY].paper);
  S.days[TODAY].checks.free = false; // 自分で外した（模写の紙）
  const less = take(SCANS.filter((a) => !a.rel.includes('模写')));
  assert.ok(!less.some((c) => c.big)); // 減ったときに「記録に入れました」と出さない
  take(SCANS);
  assert.strictEqual(S.days[TODAY].checks.free, false);
  assert.strictEqual(JSON.stringify(S.days[TODAY].paper), before);
});
