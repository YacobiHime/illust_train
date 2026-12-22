// 演習の進み具合を自動で測る仕組み（progress.js）と、学ぶの要点・クイズ（knowledge.js）のテスト
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Progress = require('../src/progress.js');
const Ink = require('../src/inkcheck.js');
const { LEARN, LEARN_COMMON } = require('../src/knowledge.js');

// curriculum.js はブラウザ用なので、読み込んで中の定数を取り出す
const src = fs.readFileSync(path.join(__dirname, '../src/curriculum.js'), 'utf8');
const { CURRICULUM, FREE_PLAN, FREE_BASIC } = new Function(`${src}; return { CURRICULUM, FREE_PLAN, FREE_BASIC };`)();
const ALL = CURRICULUM.flatMap((l) => l.exercises.map((e) => ({ ...e, lesson: l })));
const EX = Object.fromEntries(ALL.map((e) => [e.id, e]));
const state = () => ({ settings: {}, completed: [], box_count: 0, days: {}, ex_progress: {} });

test('どの演習にも、学ぶの要点とクイズがある（答えの番号も正しい）', () => {
  for (const e of ALL) {
    const L = LEARN[e.id];
    assert.ok(L, `${e.id} の学ぶ`);
    assert.ok(L.why && L.how.length && L.mistakes.length, e.id);
    assert.ok(L.quiz.length >= 1, `${e.id} のクイズ`);
    for (const q of L.quiz) {
      assert.ok(q.c.length >= 2 && Number.isInteger(q.a) && q.a >= 0 && q.a < q.c.length, `${e.id}: ${q.q}`);
      assert.ok(q.why, `${e.id}: ${q.q} の解説`);
    }
  }
  for (const id of Object.keys(LEARN)) assert.ok(EX[id], `${id} はカリキュラムにある`);
  assert.ok(LEARN_COMMON.length >= 3);
});

test('レッスンの順番：250ボックス → レッスン2、250シリンダー → レッスン6 → 25ホイール → レッスン7', () => {
  const ids = CURRICULUM.map((l) => l.id);
  assert.deepStrictEqual(ids, ['l0', 'l1', 'c250', 'l2', 'c25t', 'l3', 'l4', 'l5', 'c250c', 'l6', 'c25w', 'l7']);
  // レッスン1は線 → 楕円 → 箱の順
  assert.deepStrictEqual(CURRICULUM[1].exercises.map((e) => e.id).slice(0, 4), ['l1-superimposed', 'l1-ghosted-lines', 'l1-ghosted-planes', 'l1-ellipse-tables']);
  // 描く演習には目安がある（レッスン0だけ学ぶだけ）
  for (const e of ALL) assert.ok(e.id === 'l0-read' ? !e.goal : e.goal && (e.goal.count || e.goal.min), e.id);
});

test('自由描き：頭は レッスン1、人体は レッスン2 を終えるまで出ない', () => {
  assert.strictEqual(FREE_PLAN[0].needs, 'l1');
  assert.strictEqual(FREE_PLAN[2].needs, 'l2');
  assert.strictEqual(FREE_PLAN[4].needs, 'l2');
  assert.ok(!FREE_PLAN[1].needs && FREE_BASIC.title);
});

test('学んで、描いた時間が目安に届いたら完了', () => {
  const S = state();
  const ex = EX['l1-ellipse-tables'];
  Progress.addTime(S, ex.id, 50 * 60);
  assert.strictEqual(Progress.isDone(S, ex), false, '学ぶ前は完了にならない');
  Progress.learn(S, ex.id, '2026-12-20');
  assert.strictEqual(Progress.isDone(S, ex), true);
  assert.strictEqual(S.ex_progress[ex.id].learned_on, '2026-12-20');
  // レッスン0は学ぶだけで完了
  const l0 = EX['l0-read'];
  assert.strictEqual(Progress.isDone(S, l0), false);
  Progress.learn(S, l0.id);
  assert.strictEqual(Progress.isDone(S, l0), true);
  assert.deepStrictEqual(Progress.completedIds(S, ALL), ['l0-read', 'l1-ellipse-tables']);
});

test('数える：同じ日に前の演習も描いていたら、その分を引く。数え直しは上書き', () => {
  const S = state();
  const day = (S.days['2026-12-20'] = {});
  assert.strictEqual(Progress.recordCount(day, 'l1-superimposed', 6), 6);
  assert.strictEqual(Progress.recordCount(day, 'l1-ghosted-lines', 10), 4, '前の演習の6つを引く');
  assert.strictEqual(Progress.recordCount(day, 'l1-ghosted-lines', 13), 7, '数え直すと上書き');
  S.days['2026-12-21'] = {};
  Progress.recordCount(S.days['2026-12-21'], 'l1-ghosted-lines', 20);
  assert.strictEqual(Progress.countOf(S, 'l1-ghosted-lines'), 27);
  // 手で直す（0 未満にはならない）
  Progress.adjust(S, 'l1-ghosted-lines', 5);
  assert.strictEqual(Progress.countOf(S, 'l1-ghosted-lines'), 32);
  Progress.adjust(S, 'l1-ghosted-lines', -100);
  assert.strictEqual(Progress.countOf(S, 'l1-ghosted-lines'), 0);
  Progress.adjust(S, 'l1-ghosted-lines', 1);
  assert.strictEqual(Progress.countOf(S, 'l1-ghosted-lines'), 1);
  // 数が目安に届いたら完了（時間が足りなくても）
  const ex = EX['l1-ghosted-lines'];
  Progress.learn(S, ex.id);
  Progress.adjust(S, ex.id, ex.goal.count);
  assert.strictEqual(Progress.isDone(S, ex), true);
  assert.match(Progress.label(S, ex), /引いた線 51\/50本・描いた時間 0\/40分/);
});

test('前の版の記録を移す：手で付けた完了は完了のまま、手で数えた箱は数に入る（1回だけ）', () => {
  const S = state();
  S.completed = ['l0-read', 'l1-superimposed'];
  S.box_count = 40;
  Progress.migrate(S);
  Progress.migrate(S);
  assert.ok(Progress.isDone(S, EX['l1-superimposed']));
  assert.strictEqual(Progress.countOf(S, 'c250-boxes'), 40);
  assert.strictEqual(S.settings.progress_migrated, true);
});

test('絵から、離れて描いた形の数を数える（小さなごみと紙の枠は数えない）', () => {
  const W = 400, H = 300;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const ink = (x, y) => { const i = (y * W + x) * 4; data[i] = data[i + 1] = data[i + 2] = 20; };
  const rect = (x0, y0, w, h) => {
    for (let x = x0; x <= x0 + w; x++) { ink(x, y0); ink(x, y0 + h); }
    for (let y = y0; y <= y0 + h; y++) { ink(x0, y); ink(x0 + w, y); }
  };
  rect(20, 20, 60, 40);
  rect(120, 30, 50, 50);
  rect(250, 150, 80, 60);
  ink(390, 290); ink(391, 290); // ごみ
  rect(1, 1, W - 3, H - 3); // 紙の枠
  assert.strictEqual(Progress.countShapes({ width: W, height: H, data }, Ink), 3);
  // 白紙は 0
  assert.strictEqual(Progress.countShapes({ width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255) }, Ink), 0);
});

test('数える：前の演習と数え方が違っても、前に数えたときの全体の数を引く', () => {
  const day = {};
  // ゴースティング線を描いて保存 → 線 30本（そのときの平面は 2 と数えられていた）
  assert.strictEqual(Progress.recordCount(day, 'l1-ghosted-lines', 30, 'lines', { blobs: 9, lines: 30, sets: 28, planes: 2 }), 30);
  // 同じキャンバスで平面を描く：平面は、線のときに数えていた 2 から数える
  assert.strictEqual(Progress.recordCount(day, 'l1-ghosted-planes', 6, 'planes', { blobs: 12, lines: 54, sets: 50, planes: 6 }), 4);
  assert.deepStrictEqual(day.drill_snap, { blobs: 12, lines: 54, sets: 50, planes: 6 });
  // 数え直しても base は変わらない
  assert.strictEqual(Progress.recordCount(day, 'l1-ghosted-planes', 7, 'planes', { blobs: 12, lines: 60, sets: 55, planes: 7 }), 5);
  // 古い記録（drill_snap なし）は、前と同じく他の演習の last を引く
  const old = { drill_counts: { 'l1-superimposed': { base: 0, last: 6 } } };
  assert.strictEqual(Progress.recordCount(old, 'l1-ghosted-lines', 10, 'lines'), 4);
});

test('やった日の数と、進み具合の文', () => {
  const S = state();
  const ex = EX['l1-ghosted-lines'];
  assert.strictEqual(Progress.daysOf(S, ex.id), 0);
  S.days['2026-12-19'] = { drill_sec: { [ex.id]: 300 } };
  S.days['2026-12-20'] = { drill_counts: { [ex.id]: { base: 0, last: 12 } } };
  S.days['2026-12-21'] = { drill_sec: { 'l1-superimposed': 100 } };
  Progress.addTime(S, ex.id, 600);
  assert.strictEqual(Progress.daysOf(S, ex.id), 2);
  assert.strictEqual(Progress.label(S, ex), '引いた線 12/50本・描いた時間 10/40分・やった日 2日');
  assert.strictEqual(Progress.countWord(EX['l1-ghosted-planes']), '平面');
  assert.strictEqual(Progress.countWord(EX['c250-boxes']), '箱');
  assert.strictEqual(Progress.countWord(EX['l1-funnels']), '数えた形');
});

test('ウォームアップの絵も、引いた演習の数に入る。数え直しは上書き。課題の平面を描いていたら課題の分に入る', () => {
  const by = Object.fromEntries(ALL.map((e) => [e.id, e]));
  const sets = by['l1-superimposed'], lines = by['l1-ghosted-lines'], planes = by['l1-ghosted-planes'], table = by['l1-ellipse-tables'];
  const S = { days: { a: {}, b: { drill_counts: { 'l1-ghosted-planes': { base: 0, last: 3 } } } }, ex_progress: {} };
  Progress.recordWarm(S.days.a, [sets, lines], { sets: 5, lines: 2, planes: 1 });
  assert.deepStrictEqual(S.days.a.warm_counts, { 'l1-superimposed': 5, 'l1-ghosted-lines': 2 }, '課題を渡さなければ平面は入れない');
  Progress.recordWarm(S.days.b, [sets, lines], { sets: 9, lines: 0, planes: 0 });
  Progress.recordWarm(S.days.b, [sets, lines], { sets: 4, lines: 0, planes: 1 }, planes);
  assert.strictEqual(Progress.countOf(S, sets.id), 9, '5 + 4（上書き）');
  assert.strictEqual(Progress.countOf(S, planes.id), 4, '課題のキャンバスの3 + ウォームアップのキャンバスの1');
  assert.strictEqual(Progress.daysOf(S, sets.id), 2);
  assert.strictEqual(Progress.daysOf(S, lines.id), 1, '0本の日は、やった日に数えない');
  // 数えない演習だけの日・線の課題（ウォームアップの線と見分けられない）は入れない
  const day = {};
  assert.deepStrictEqual(Progress.recordWarm(day, [table], { lines: 8 }, lines), []);
  assert.deepStrictEqual(day.warm_counts, {});
});
