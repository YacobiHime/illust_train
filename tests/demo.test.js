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

test('筆圧のある線：入りと抜きは細く、途中は太い・引いたところまでだけ描く', () => {
  const pts = [[0, 0], [100, 0]];
  const cum = Demo.measure(pts);
  const thick = (shape, x) => { const ys = shape.filter((p) => Math.abs(p[0] - x) < 0.6).map((p) => p[1]); return Math.max(...ys) - Math.min(...ys); };
  const all = Demo.strokeShape(pts, cum, 1, 2);
  assert.ok(thick(all, 0) < thick(all, 50) * 0.8 && thick(all, 100) < thick(all, 50) * 0.6);
  const half = Demo.strokeShape(pts, cum, 0.5, 2);
  assert.ok(Math.max(...half.map((p) => p[0])) <= 50.01);
  assert.deepStrictEqual(Demo.strokeShape(pts, cum, 0, 2), []);
  assert.deepStrictEqual(Demo.strokeShape([[5, 5], [5, 5]], [0, 0], 1, 2), []);
  const slow = Demo.strokeShape(pts, cum, 1, 2, true);
  assert.ok(thick(slow, 100) > thick(all, 100), 'ゆっくりの線は抜きが無い');
});

test('寄る範囲は図の中・縦横の比は同じ・その手順の線が入る', () => {
  let near = 0;
  for (const id of Demo.ids()) {
    const sc = Demo.script(id);
    sc.steps.forEach((st, n) => {
      const [x, y, w, h] = Demo.focusOf(sc, n);
      assert.ok(x >= 0 && y >= 0 && x + w <= 320.001 && y + h <= 200.001, `${id} ${n}`);
      assert.ok(Math.abs(w / h - 1.6) < 1e-6, `${id} ${n} の比`);
      if (w < 320) near++;
      for (const op of st.ops) {
        if (!op.pts || op.sty === 'div') continue;
        for (const p of op.pts) {
          const q = [Math.min(320, Math.max(0, p[0])), Math.min(200, Math.max(0, p[1]))]; // 図の外へ伸びる線は、図の中の分だけ
          assert.ok(q[0] >= x - 0.01 && q[0] <= x + w + 0.01 && q[1] >= y - 0.01 && q[1] <= y + h + 0.01, `${id} ${n} の線が切れる`);
        }
      }
    });
  }
  assert.ok(near >= 15, `寄る手順がある（${near}）`);
});
