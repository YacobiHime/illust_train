'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Ink = require('../src/inkcheck.js');
const Strokes = require('../src/strokes.js');

// ---- テスト用の画像（白い紙に黒いペン） ----
function paper(w, h) {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  return { width: w, height: h, data };
}
function dot(img, x, y, r) {
  for (let yy = Math.floor(y - r); yy <= Math.ceil(y + r); yy++) {
    for (let xx = Math.floor(x - r); xx <= Math.ceil(x + r); xx++) {
      if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
      if ((xx + 0.5 - x) ** 2 + (yy + 0.5 - y) ** 2 > r * r) continue;
      const i = (yy * img.width + xx) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 20;
    }
  }
}
/** 線を描く。bow … 真ん中のふくらみ（画素）、wob … 細かいゆれ（画素） */
function line(img, x1, y1, x2, y2, pen = 1.6, bow = 0, wob = 0, seed = 1) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
  const steps = Math.ceil(len * 2);
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const o = bow * 4 * t * (1 - t) + wob * Math.sin(t * 23 + seed);
    dot(img, x1 + (x2 - x1) * t + nx * o, y1 + (y2 - y1) * t + ny * o, pen);
  }
}
function ellipse(img, cx, cy, a, b, deg, pen = 1.6) {
  const th = (deg * Math.PI) / 180;
  const steps = Math.ceil((a + b) * 6);
  for (let k = 0; k < steps; k++) {
    const phi = (k / steps) * 2 * Math.PI;
    const lx = a * Math.cos(phi), ly = b * Math.sin(phi);
    dot(img, cx + lx * Math.cos(th) - ly * Math.sin(th), cy + lx * Math.sin(th) + ly * Math.cos(th), pen);
  }
}
/** いつも同じ並びになる乱数 */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

test('ゴースティング線：交わっていても1本ずつ数える（端の点は数えない）', () => {
  const img = paper(1600, 1200);
  const r = rng(7);
  const n = 14;
  for (let k = 0; k < n; k++) {
    const x0 = 150 + r() * 1300, y0 = 150 + r() * 900;
    const a = r() * Math.PI, L = 250 + r() * 350;
    const x1 = Math.min(1550, Math.max(50, x0 + Math.cos(a) * L)), y1 = Math.min(1150, Math.max(50, y0 + Math.sin(a) * L));
    dot(img, x0, y0, 4); dot(img, x1, y1, 4);
    line(img, x0, y0, x1, y1, 1.6, (r() - 0.5) * 8, 0.8, k);
  }
  const c = Strokes.countAll(img, Ink);
  assert.ok(c.blobs < n, `交わってかたまりが減っている（${c.blobs}）`);
  assert.strictEqual(c.lines, n);
});

test('重ね線：何度もなぞった線は1組。交わる組も分ける', () => {
  const img = paper(1600, 1200);
  const r = rng(3);
  const groups = [[200, 200, 900, 260], [250, 700, 800, 300], [1000, 150, 1450, 900], [300, 1000, 1400, 1050], [700, 500, 1200, 700]];
  for (const [x0, y0, x1, y1] of groups) {
    for (let p = 0; p < 7; p++) {
      const j = () => (r() - 0.5) * 10;
      line(img, x0 + j(), y0 + j(), x1 + j(), y1 + j(), 1.4, (r() - 0.5) * 6, 0.6, p);
    }
  }
  const c = Strokes.countAll(img, Ink);
  assert.strictEqual(c.sets, groups.length);
});

test('ゴースティング平面：辺と対角線で1枚。重なった平面も、対角線のない平面も数える', () => {
  const img = paper(1600, 1200);
  const planes = [
    [[150, 150], [550, 120], [600, 420], [180, 450]],
    [[450, 300], [850, 350], [800, 650], [420, 600]], // 1枚目と重なる
    [[1000, 150], [1450, 250], [1400, 520], [1050, 480]],
    [[200, 750], [600, 700], [650, 1050], [150, 1000]],
    [[900, 700], [1400, 750], [1300, 1100], [950, 1050]],
  ];
  planes.forEach((q, i) => {
    for (const [x, y] of q) dot(img, x, y, 4);
    const ext = (a, b) => { // 少しはみ出して引く
      const dx = b[0] - a[0], dy = b[1] - a[1];
      line(img, a[0] - dx * 0.03, a[1] - dy * 0.03, b[0] + dx * 0.04, b[1] + dy * 0.04, 1.6, 3, 0.6, i);
    };
    for (let k = 0; k < 4; k++) ext(q[k], q[(k + 1) % 4]);
    if (i !== 4) { ext(q[0], q[2]); ext(q[1], q[3]); }
  });
  const c = Strokes.countAll(img, Ink);
  assert.strictEqual(c.planes, planes.length);
  assert.strictEqual(c.lines, 4 * 6 + 4, '辺と対角線');
});

test('平面の中の楕円があっても、平面の数は変わらない。白い紙は 0', () => {
  const img = paper(1600, 1200);
  const planes = [[[200, 200], [700, 180], [720, 600], [220, 620]], [[900, 300], [1400, 350], [1350, 800], [950, 750]]];
  for (const q of planes) {
    for (let k = 0; k < 4; k++) line(img, ...q[k], ...q[(k + 1) % 4]);
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    ellipse(img, cx, cy, 230, 190, 5);
  }
  assert.strictEqual(Strokes.countAll(img, Ink).planes, 2);
  const blank = Strokes.countAll(paper(400, 300), Ink);
  assert.deepStrictEqual([blank.blobs, blank.lines, blank.sets, blank.planes], [0, 0, 0, 0]);
});
