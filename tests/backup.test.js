// スマホ版の記録の控え（backup.js）のテスト
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Backup = require('../src/backup.js');
const Paper = require('../src/paper.js');
const Session = require('../src/session.js');

const src = fs.readFileSync(path.join(__dirname, '../src/curriculum.js'), 'utf8');
const ALL = new Function(`${src}\nreturn CURRICULUM;`)().flatMap((l) => l.exercises);
const fresh = () => ({ task: 'l0-read', task_set: false, days: {}, ex_progress: {}, scans: [], session: null, sending: [], drive: { roots: [], off: [] }, mine: {}, studies: {}, pc: null, backup: null, settings: { plan_min: 30, sound: true } });
const AT = new Date(2026, 11, 24, 21).getTime();
/** 練習する（min 分を、課題 id で） */
function draw(S, day, min, id = 'c250-boxes') {
  const s = Session.create([{ key: 'drill', kind: 'drawabox', exId: id, min }], day);
  Session.start(s, 0);
  Session.credit(s, min * 60000, min * 60000);
  Paper.record(S, s);
}
const used = () => {
  const S = fresh();
  Object.assign(S, { task: 'l1-rough', task_set: true, settings: { plan_min: 45, sound: false } });
  draw(S, '2026-12-20', 30);
  draw(S, '2026-12-22', 20, 'l1-superimposed');
  S.days['2026-12-22'].papers = 3;
  S.studies = { 'my-aa': { name: 'ねこ.png', copies: 2, last: '2026-12-20' } };
  S.scans = [{ file: 'x.jpg' }];
  S.drive = { roots: [{ id: 'R', name: '模写', owner: 'ref@example.com' }], off: [] };
  return S;
};
const roundtrip = (S) => Backup.read(Backup.make(S, ALL, AT), ALL);
const core = ({ days, ex_progress, studies, task, settings }) => JSON.parse(JSON.stringify({ days, ex_progress, studies, task, settings }));

test('入れ直したスマホに読み戻すと、記録が元どおりになる', () => {
  const S = used();
  const T = fresh();
  Backup.merge(T, roundtrip(S), ALL);
  const a = core(S), b = core(T);
  assert.deepStrictEqual(Object.keys(b.days), Object.keys(a.days));
  for (const k of Object.keys(a.days)) assert.deepStrictEqual(b.days[k], a.days[k]);
  for (const id of Object.keys(a.ex_progress)) assert.strictEqual(b.ex_progress[id].sec, a.ex_progress[id].sec, id);
  assert.deepStrictEqual([b.studies, b.task, T.task_set, b.settings], [a.studies, a.task, true, a.settings]);
  assert.strictEqual(T.backup.day, '2026-12-24');
});

test('何度読み戻しても増えず、控えのあとに描いた分も消えない', () => {
  const S = used();
  const b = roundtrip(S);
  draw(S, '2026-12-22', 15);
  draw(S, '2026-12-25', 40);
  S.task = 'c250-boxes';
  S.settings.plan_min = 60;
  S.studies['my-aa'].copies = 3;
  const before = core(S);
  for (let i = 0; i < 3; i++) Backup.merge(S, JSON.parse(JSON.stringify(b)), ALL);
  assert.deepStrictEqual(core(S).days, before.days);
  assert.deepStrictEqual(core(S).ex_progress, before.ex_progress);
  assert.deepStrictEqual([S.studies['my-aa'].copies, S.settings.plan_min, S.scans.length, S.drive.roots.length], [3, 60, 1, 1]);
});

test('入れ直してから描いた分と、控えの両方が残る。紙の番号は、控えの続きから', () => {
  const T = fresh();
  draw(T, '2026-12-22', 5);
  draw(T, '2026-12-23', 10);
  Backup.merge(T, roundtrip(used()), ALL);
  assert.deepStrictEqual(Backup.summary(T.days), { days: 3, sec: (30 + 20 + 10) * 60 });
  assert.strictEqual(Paper.addScans(T, ['n.jpg'], '2026-12-22', null)[0].n, 4);
  assert.strictEqual(T.settings.plan_min, 30, '使い始めた設定はそのまま');
  const sum = Object.values(T.days).reduce((a, d) => a + (d.drill_sec['c250-boxes'] || 0), 0);
  assert.strictEqual(T.ex_progress['c250-boxes'].sec, sum);
});

test('控えに、画像・鍵・メールアドレスを入れない', () => {
  const t = Backup.make(used(), ALL, AT);
  assert.ok(!/@|x\.jpg|roots|scans/.test(t), t);
});

test('ちがうファイルは、わけを付けて断る。中身のおかしいところは落とす', () => {
  for (const t of ['', '{', 'null', '[]', '{"kind":"oekaki-pc-progress"}']) assert.throws(() => Backup.read(t, ALL), /ではないようです/);
  assert.throws(() => Backup.read('{"kind":"kami-de-renshu-backup","version":9}', ALL), /新しく/);
  const b = Backup.read(JSON.stringify({ kind: 'kami-de-renshu-backup', version: 1, at: 'x', task: '__proto__', task_set: true, days: { '2026-12-24': { draw_sec: -3, drill_sec: { zz: 5, 'c250-boxes': 'a' }, checks: 1, warmup_picks: [null, 'c250-boxes'] }, '<b>': {}, '2026-12-25': null }, studies: { a: null, b: { copies: 'x' } }, settings: { sound: 'x' } }), ALL);
  assert.deepStrictEqual([b.at, b.task, b.task_set, b.settings, Object.keys(b.days)], [0, '', false, {}, ['2026-12-24']]);
  assert.deepStrictEqual(b.days['2026-12-24'], { checks: { warmup: false, drill: false, free: false, memo: false }, warmup_picks: ['c250-boxes'], sessions: 0, ok: false, draw_sec: 0, drill_sec: {}, papers: 0 });
  assert.deepStrictEqual(b.studies, { b: { name: '', copies: 0, last: '' } });
  Backup.merge(fresh(), b, ALL);
});

test('控えを取らずに7日描いたら知らせ、取ったら消える', () => {
  const S = fresh();
  for (let i = 10; i < 16; i++) draw(S, `2026-12-${i}`, 5);
  assert.strictEqual(Backup.remind(S), false);
  draw(S, '2026-12-16', 5);
  assert.strictEqual(Backup.remind(S), true);
  S.backup = { at: AT, day: '2026-12-16' };
  assert.strictEqual(Backup.since(S), 0);
});
