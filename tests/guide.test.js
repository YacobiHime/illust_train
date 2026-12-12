// 頭・箱のガイドの計算のテスト（node --test tests で実行）
const test = require('node:test');
const assert = require('node:assert');
const Guide = require('../src/guide.js');

const view = { cx: 0, cy: 0, scale: 100 };
const visible = (h, kind) => h.lines.filter((l) => l.kind === kind && !l.hidden).flatMap((l) => l.points);

test('正面の頭：中心線は縦、目の線は横', () => {
  const h = Guide.head({ yaw: 0, pitch: 0, roll: 0, persp: 0, ...view });
  assert.ok(h.facing);
  for (const [x] of visible(h, 'center')) assert.ok(Math.abs(x) < 1e-9);
  for (const [, y] of visible(h, 'eye')) assert.ok(Math.abs(y) < 1e-9);
  assert.strictEqual(h.outline.r, 100);
});

test('右を向くと鼻が右、後ろを向くと顔は見えない', () => {
  const r = Guide.head({ yaw: 40, pitch: 0, roll: 0, persp: 0, ...view });
  const nose = r.lines.find((l) => l.kind === 'nose');
  assert.ok(nose.points[1][0] > nose.points[0][0]);
  assert.strictEqual(Guide.head({ yaw: 180, pitch: 0, roll: 0, persp: 0, ...view }).facing, false);
});

test('見上げる（pitch +）と目の線が画面の上に出る', () => {
  const h = Guide.head({ yaw: 0, pitch: 30, roll: 0, persp: 0, ...view });
  assert.ok(Math.min(...visible(h, 'eye').map((p) => p[1])) < -1);
});

test('パースが強いほど輪郭の円が大きく見える', () => {
  const r0 = Guide.head({ yaw: 0, pitch: 0, roll: 0, persp: 0, ...view }).outline.r;
  const r1 = Guide.head({ yaw: 0, pitch: 0, roll: 0, persp: 1, ...view }).outline.r;
  assert.ok(r1 > r0);
});

test('箱：正面は4辺、斜めからは9辺が見えて3辺が隠れる', () => {
  const b0 = Guide.box({ yaw: 0, pitch: 0, roll: 0, persp: 0, w: 1, h: 1, d: 1, ...view });
  assert.strictEqual(b0.edges.filter((e) => !e.hidden).length, 4);
  const b1 = Guide.box({ yaw: 30, pitch: -20, roll: 0, persp: 0.5, w: 1, h: 1, d: 1, ...view });
  assert.strictEqual(b1.edges.filter((e) => !e.hidden).length, 9);
  assert.strictEqual(b1.edges.filter((e) => e.hidden).length, 3);
  // 見えている面はちょうど3つ（正面・右・上のどれかの組み合わせ）
  assert.strictEqual(b1.facing.filter(Boolean).length, 3);
});
