'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Examples = require('../src/examples.js');
const Demo = require('../src/demo.js');

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const pt = (p) => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]);

test('お手本の図があるものには、どれも動きで見る手順がある', () => {
  for (const id of Examples.ids()) assert.ok(Demo.has(id), id);
  assert.deepStrictEqual(Demo.ids().sort(), Examples.ids().sort());
});

test('手順のデータが壊れていない（数・時間・説明）', () => {
  for (const id of Demo.ids()) {
    const sc = Demo.script(id);
    assert.ok(sc.steps.length >= 3, `${id} の手順は3つ以上`);
    for (const st of sc.steps) {
      assert.ok(st.cap && st.cap.length >= 6, `${id} の説明`);
      assert.ok(st.ops.length >= 1, `${id} の動き`);
      let prev = -1;
      for (const op of st.ops) {
        assert.ok(num(op.ms) && op.ms >= 0 && num(op.start), `${id} ${op.t} の時間`);
        assert.ok(op.start >= prev, `${id} の順番`);
        prev = op.start;
        if (op.t === 'line' || op.t === 'ghost' || op.t === 'fill') {
          assert.ok(op.pts.length >= 2 && op.pts.every(pt), `${id} ${op.t} の点`);
          for (const p of op.pts) assert.ok(p[0] > -60 && p[0] < 380 && p[1] > -60 && p[1] < 260, `${id} の点が図の外：${p}`);
        }
        if (op.t === 'dot') assert.ok(pt(op.p));
        if (op.t === 'label') assert.ok(num(op.x) && num(op.y) && op.s.length > 0);
        if (op.t === 'line') assert.ok(['ink', 'soft', 'thin', 'hid', 'ok', 'bad', 'badthin', 'acc', 'ghost', 'c1', 'c2', 'c3', 'div'].includes(op.sty), op.sty);
      }
      assert.ok(st.dur > 0);
    }
    const total = Demo.total(sc);
    assert.ok(total > 5000 && total < 45000, `${id} は5〜45秒（${total}）`);
  }
});

test('素振りは紙に線を残さない・ゆっくりの失敗例は速い線より長い', () => {
  const sc = Demo.script('l1-ghosted-lines');
  const ops = sc.steps.flatMap((s) => s.ops);
  const ghost = ops.find((o) => o.t === 'ghost');
  assert.ok(ghost && ghost.reps >= 2);
  const lines = ops.filter((o) => o.t === 'line' && o.ms > 0);
  const bad = lines.find((o) => o.sty === 'bad');
  const good = lines.find((o) => o.sty === 'ink');
  assert.ok(bad.ms > good.ms * 2, '失敗例はゆっくり');
  // 同じ id は同じ手順（決まった乱数）
  assert.strictEqual(JSON.stringify(Demo.script('l1-rough')), JSON.stringify(Demo.script('l1-rough')));
});
