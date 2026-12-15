// 今日のメニュー（時間を選ぶと並ぶ）のテスト
const test = require('node:test');
const assert = require('node:assert');
const Plan = require('../src/plan.js');

const W = [{ id: 'l1-superimposed', name: '重ね線', wdesc: '線を数本' }, { id: 'l1-ghosted-lines', name: 'ゴースティング線', wdesc: '点を打って線を数本' }];
const TASK = { id: 'l1-ellipse-tables', name: '楕円の表', desc: '枠の中に楕円を並べる。', lessonTitle: 'レッスン1' };
const FREE = { title: '分析模写', desc: '模写する。' };
const base = { warmups: W, task: TASK, free: FREE, memoryDue: 0, headDay: false };
const sum = (items) => items.reduce((a, i) => a + i.min, 0);

test('どの時間でも、合計が選んだ時間になる', () => {
  for (const total of [...Plan.MINUTES, 7, 15, 90, 120]) {
    for (const opts of [{}, { freeOnly: true }, { more: true }, { memoryDue: 2, headDay: true }, { warmups: [] }, { task: null }]) {
      const items = Plan.build({ ...base, ...opts, total });
      assert.strictEqual(sum(items), total, `${total}分 ${JSON.stringify(opts)}`);
      assert.ok(items.every((i) => i.min >= 1 && ['warmup', 'drill', 'free'].includes(i.key) && i.label && i.short && i.desc));
    }
  }
});

test('30分：ウォームアップ2つ・課題10分・自由描き15分（いままでの配分と同じ）', () => {
  const items = Plan.build({ ...base, total: 30 });
  assert.deepStrictEqual(items.map((i) => [i.kind, i.min]), [['warmup', 3], ['warmup', 2], ['drawabox', 10], ['free', 15]]);
  assert.strictEqual(items[0].exId, 'l1-superimposed');
  assert.strictEqual(items[2].exId, 'l1-ellipse-tables');
  assert.ok(items[3].label.includes('分析模写'));
});

test('50%ルール：自由描きの時間は、ウォームアップと課題を合わせた時間とほぼ同じか多い', () => {
  for (const total of [10, 20, 30, 45, 60, 90]) {
    const items = Plan.build({ ...base, total });
    const freeMin = sum(items.filter((i) => i.key === 'free'));
    assert.ok(freeMin >= total / 2 - 1, `${total}分：自由描き${freeMin}分`);
  }
});

test('2分はウォームアップ1つだけ。もう少し描くときは課題から', () => {
  assert.deepStrictEqual(Plan.build({ ...base, total: 2 }).map((i) => [i.kind, i.min]), [['warmup', 2]]);
  assert.deepStrictEqual(Plan.build({ ...base, total: 2, more: true }).map((i) => i.kind), ['drawabox']);
  const more = Plan.build({ ...base, total: 20, more: true });
  assert.ok(!more.some((i) => i.kind === 'warmup'));
  assert.deepStrictEqual(more.map((i) => [i.kind, i.min]), [['drawabox', 8], ['free', 12]]);
});

test('全部自由描き・記憶で描く絵・頭部の日', () => {
  assert.deepStrictEqual(Plan.build({ ...base, total: 30, freeOnly: true }).map((i) => [i.kind, i.min]), [['free', 30]]);
  const items = Plan.build({ ...base, total: 30, memoryDue: 1, headDay: true });
  assert.deepStrictEqual(items.slice(-2).map((i) => [i.kind, i.min]), [['memory', 5], ['free', 10]]);
  const sun = Plan.build({ ...base, total: 45, memoryDue: 1, headDay: true });
  assert.deepStrictEqual(sun.slice(-3).map((i) => [i.kind, i.min]), [['memory', 5], ['headdrill', 5], ['free', 15]]);
  // 自由描きが短いときは足さない
  assert.ok(!Plan.build({ ...base, total: 10, memoryDue: 3 }).some((i) => i.kind === 'memory'));
});

test('課題を全部終えたら復習、ウォームアップが無ければその分は自由描きへ', () => {
  assert.strictEqual(Plan.build({ ...base, total: 30, task: null })[2].kind, 'review');
  const items = Plan.build({ ...base, total: 30, warmups: [] });
  assert.deepStrictEqual(items.map((i) => [i.kind, i.min]), [['drawabox', 10], ['free', 20]]);
});

test('分数の取り扱い', () => {
  assert.strictEqual(Plan.clampMin('abc'), Plan.DEFAULT_MIN);
  assert.strictEqual(Plan.clampMin(0), Plan.DEFAULT_MIN);
  assert.strictEqual(Plan.clampMin(999), 240);
  assert.deepStrictEqual(Plan.split(15), [2, 5, 8]);
  assert.deepStrictEqual(Plan.split(90), [10, 35, 45]);
});

test('ウォームアップは課題と同じ演習を選ばず、ほかに候補があれば同じ種類も避ける', () => {
  const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
  // 何も終えていない：候補は重ね線とゴースティング線。課題が重ね線なら、ゴースティング線だけ
  assert.deepStrictEqual(Plan.pickWarmups(['l1-superimposed', 'l1-ghosted-lines'], 'l1-superimposed'), ['l1-ghosted-lines']);
  // 課題が楕円なら、楕円のウォームアップは選ばない（線と箱を1つずつ）
  const done = ['l1-superimposed', 'l1-ghosted-lines', 'l1-ghosted-planes', 'l1-ellipse-tables', 'l1-ellipses-in-planes', 'l1-rough'];
  for (let k = 0; k < 20; k++) {
    const p = Plan.pickWarmups(done, 'l1-funnels', seq((k * 0.37) % 1, (k * 0.61) % 1));
    assert.strictEqual(p.length, 2);
    assert.ok(p.every((id) => Plan.groupOf(id) !== 'ellipse'), p.join());
    assert.notStrictEqual(Plan.groupOf(p[0]), Plan.groupOf(p[1]), '2つは違う種類');
  }
  // 課題と同じ種類しか無ければ、同じ演習以外から選ぶ
  assert.deepStrictEqual(Plan.pickWarmups(['l1-superimposed', 'l1-ghosted-lines', 'l1-ghosted-planes'], 'l1-ghosted-planes', () => 0).sort(), ['l1-ghosted-lines', 'l1-superimposed']);
  // 課題が無い（全部終えた）ときは、ふつうに2つ
  assert.strictEqual(Plan.pickWarmups(done, null).length, 2);
  assert.deepStrictEqual(Plan.pickWarmups([], 'l1-funnels'), []);
});
