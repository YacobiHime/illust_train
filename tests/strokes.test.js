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
/** 透視の箱の8つの角（画面の座標）。c … 中心 [x, y, z]、size … [幅, 高さ, 奥行き]、yaw・pitch … 回転（ラジアン） */
function projectBox(W, H, c, size, yaw, pitch, f = 1600) {
  const pts = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    let x = sx * size[0] / 2, y = sy * size[1] / 2, z = sz * size[2] / 2;
    [x, z] = [x * Math.cos(yaw) - z * Math.sin(yaw), x * Math.sin(yaw) + z * Math.cos(yaw)];
    [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)];
    x += c[0]; y += c[1]; z += c[2];
    pts.push([W / 2 + (f * x) / z, H / 2 + (f * y) / z]);
  }
  return pts;
}
/** 箱の12本の辺（角の番号の組。1つの軸だけ違う角どうし） */
const BOX_EDGES = [];
for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if ([1, 2, 4].includes(i ^ j)) BOX_EDGES.push([i, j]);
/** 箱を描く（隠れた辺も描く）。辺は少しはみ出し、少し弓なりにする */
function drawBox(img, pts, r = Math.random, pen = 1.6) {
  for (const [i, j] of BOX_EDGES) {
    const a = pts[i], b = pts[j], dx = b[0] - a[0], dy = b[1] - a[1];
    line(img, a[0] - dx * 0.03, a[1] - dy * 0.03, b[0] + dx * 0.04, b[1] + dy * 0.04, pen, (r() - 0.5) * 4, 0.5, i + j);
  }
}
function box3d(img, c, size, yaw, pitch, r = Math.random) {
  const pts = projectBox(img.width, img.height, c, size, yaw, pitch);
  drawBox(img, pts, r);
  return pts;
}
/** 紙に収まり、辺がどれも短すぎない箱を、ランダムに作る（収まらなければ null） */
function randomBox(W, H, r, spread = 1) {
  const sgn = () => (r() < 0.5 ? -1 : 1);
  for (let tries = 0; tries < 50; tries++) {
    const z = 2600 + r() * 1200;
    const c = [(r() - 0.5) * W * spread * z / 1600, (r() - 0.5) * H * spread * z / 1600, z];
    const sz = [300 + r() * 250, 300 + r() * 250, 300 + r() * 250].map((v) => v * z / 2600);
    const pts = projectBox(W, H, c, sz, sgn() * (0.35 + r() * 0.5), sgn() * (0.3 + r() * 0.3));
    if (pts.some(([x, y]) => x < 50 || y < 50 || x > W - 50 || y > H - 50)) continue;
    if (BOX_EDGES.some(([i, j]) => Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) < 70)) continue;
    return pts;
  }
  return null;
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

test('ゴースティング平面：辺と対角線で1枚。重なった平面も分ける。対角線のない平面は数えない', () => {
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
  assert.strictEqual(c.planes, planes.length - 1, '対角線のない1枚は入らない');
  assert.strictEqual(c.openQuads.length, 1);
  assert.strictEqual(c.frames, planes.length, '枠の四角形としては全部');
  assert.strictEqual(c.lines, 4 * 6 + 4, '辺と対角線');
});

test('平面の中の楕円があっても、枠の数は変わらない。白い紙は 0', () => {
  const img = paper(1600, 1200);
  const planes = [[[200, 200], [700, 180], [720, 600], [220, 620]], [[900, 300], [1400, 350], [1350, 800], [950, 750]]];
  for (const q of planes) {
    for (let k = 0; k < 4; k++) line(img, ...q[k], ...q[(k + 1) % 4]);
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    ellipse(img, cx, cy, 230, 190, 5);
  }
  assert.strictEqual(Strokes.countAll(img, Ink).frames, 2);
  const blank = Strokes.countAll(paper(400, 300), Ink);
  assert.deepStrictEqual([blank.blobs, blank.lines, blank.sets, blank.planes], [0, 0, 0, 0]);
});

test('箱：重なった箱も数える。離れた箱は1つずつ、線だけの絵は箱にならない', () => {
  // 重なり合った箱（角どうしが触れて線がつながった箱は、線の数から見積もる）
  for (const seed of [2, 5]) {
    const img = paper(1600, 1200), r = rng(seed * 97 + 8);
    let n = 0;
    for (let i = 0; i < 8; i++) { const p = randomBox(1600, 1200, r); if (p) { drawBox(img, p, r); n++; } }
    const c = Strokes.countAll(img, Ink);
    assert.ok(c.blobs < n, `重なってかたまりが減っている（${c.blobs}）`);
    assert.ok(Math.abs(c.boxes - n) <= 1, `箱 ${n}個 → ${c.boxes}`);
  }
  // 離れた箱
  const img = paper(1600, 1200);
  box3d(img, [-900, -500, 3000], [450, 420, 450], 0.6, 0.4);
  box3d(img, [0, -450, 3000], [420, 380, 420], -0.5, 0.35);
  box3d(img, [850, 450, 3000], [420, 420, 380], 0.4, -0.45);
  const c = Strokes.countAll(img, Ink);
  assert.strictEqual(c.boxes, 3);
  assert.strictEqual(c.boxGroups.length, 3, '箱ごとに線のまとまりが1つ');
  // 平行な線だけの絵は、箱のまとまりにならない
  const lines = paper(1600, 1200);
  for (let k = 0; k < 8; k++) line(lines, 100 + k * 170, 100, 200 + k * 160, 1000);
  assert.strictEqual(Strokes.countAll(lines, Ink).boxGroups.length, 0);
});

test('平面：同じキャンバスにぽつんと引いた線があっても、平面の数は増えない', () => {
  const img = paper(1600, 1200);
  for (let k = 0; k < 14; k++) line(img, 80 + (k % 7) * 90, 100 + Math.floor(k / 7) * 500, 140 + (k % 7) * 95, 450 + Math.floor(k / 7) * 500);
  const planes = [[[900, 150], [1250, 120], [1300, 420], [930, 450]], [[950, 650], [1400, 700], [1350, 1050], [1000, 1000]]];
  for (const q of planes) {
    for (let k = 0; k < 4; k++) line(img, ...q[k], ...q[(k + 1) % 4]);
    line(img, ...q[0], ...q[2]); line(img, ...q[1], ...q[3]);
  }
  const c = Strokes.countAll(img, Ink);
  assert.strictEqual(c.lines, 14 + 12);
  assert.strictEqual(c.planes, 2);
});

/** 重ね線：始点はそろえ、終点は spread（長さに対する割合）だけばらける */
function bundle(img, x0, y0, x1, y1, r, spread, pen = 1.4) {
  const L = Math.hypot(x1 - x0, y1 - y0);
  for (let p = 0; p < 8; p++) {
    const j = (k) => (r() - 0.5) * 2 * k * L;
    line(img, x0 + j(0.006), y0 + j(0.006), x1 + j(spread), y1 + j(spread), pen, (r() - 0.5) * 0.02 * L, 0.6, p);
  }
}

test('重ね線：束だけを数える。きれいに重なった束も、終わりが広がった束も1組。1回だけの線は数えない', () => {
  const r = rng(11);
  const img = paper(1600, 1131);
  bundle(img, 80, 120, 600, 80, r, 0.04);
  bundle(img, 80, 260, 620, 250, r, 0.008); // きれいに重なった束
  bundle(img, 100, 400, 640, 720, r, 0.05); // 下の束と交わる
  bundle(img, 60, 700, 510, 360, r, 0.01);
  for (let k = 0; k < 5; k++) line(img, 900, 100 + k * 90, 1400, 130 + k * 80, 1.4, 4, 0.6, k);
  line(img, 900, 700, 1400, 700, 1.4); line(img, 900, 716, 1400, 716, 1.4); // すぐ近くに並べた2本
  const c = Strokes.countAll(img, Ink);
  assert.strictEqual(c.sets, 4);
  assert.strictEqual(c.mixed.sets, 4);
  assert.strictEqual(c.mixed.lines, 7, '束の線は、1回だけの線に入らない');
});

test('重ね線：太いペンで1回ずつ引いた線は、束と間違えない', () => {
  const img = paper(1600, 1131);
  for (let k = 0; k < 6; k++) line(img, 100, 120 + k * 150, 900, 160 + k * 140, 5, 6, 0.8, k);
  const c = Strokes.countAll(img, Ink);
  assert.strictEqual(c.sets, 0);
  assert.strictEqual(c.mixed.lines, 6);
});

test('同じキャンバスに混ぜて描いても、重ね線・線・平面に分ける。弓なりの対角線でもよい', () => {
  const r = rng(5);
  const img = paper(1600, 1131);
  bundle(img, 60, 80, 480, 40, r, 0.03);
  bundle(img, 80, 180, 430, 400, r, 0.03);
  line(img, 80, 520, 420, 560, 1.4); line(img, 80, 620, 420, 600, 1.4); line(img, 80, 700, 420, 760, 1.4);
  const plane = (q, d1, d2) => {
    for (let k = 0; k < 4; k++) line(img, ...q[k], ...q[(k + 1) % 4], 1.4);
    if (d1 != null) line(img, ...q[0], ...q[2], 1.4, d1);
    if (d2 != null) line(img, ...q[1], ...q[3], 1.4, d2);
  };
  plane([[700, 80], [1100, 60], [1130, 380], [720, 400]], 20, -18); // 対角線が弓なり
  plane([[1200, 500], [1520, 520], [1500, 860], [1180, 840]], 2, 3);
  plane([[640, 600], [1040, 580], [1060, 960], [620, 980]], 4, null); // 対角線が1本だけ
  const c = Strokes.countAll(img, Ink);
  assert.deepStrictEqual([c.mixed.sets, c.mixed.lines, c.mixed.planes, c.mixed.frames, c.openQuads.length], [2, 3, 2, 3, 1]);
});

test('濃い線と一緒に描いた薄い線も数える（白いキャンバス）', () => {
  const img = paper(1600, 1131);
  for (let k = 0; k < 4; k++) line(img, 100, 100 + k * 120, 700, 130 + k * 110, 1.4);
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i] < 255) img.data[i] = img.data[i + 1] = img.data[i + 2] = 200; // ここまでは薄い
  for (let k = 0; k < 3; k++) line(img, 900, 100 + k * 120, 1500, 130 + k * 110, 2.4);
  assert.strictEqual(Strokes.countAll(img, Ink).lines, 7);
});

test('線を1本ずつ測る：交わっていても、それぞれの曲がりが分かる', () => {
  const img = paper(1400, 1000);
  line(img, 150, 150, 750, 150, 1.6, 12); // 曲がり 2%
  line(img, 150, 700, 750, 700, 1.6, 0);
  line(img, 150, 150, 150, 700, 1.6, 0);
  line(img, 750, 150, 750, 700, 1.6, 0);
  line(img, 150, 150, 750, 700, 1.6, 24); // 曲がり 約3%
  line(img, 150, 700, 750, 150, 1.6, 0);
  line(img, 900, 200, 1300, 260, 1.6, 0, 3); // ふるえた線
  const { lines, sets } = Strokes.measureAll(img, Ink);
  assert.strictEqual(lines.length, 7);
  assert.strictEqual(sets.length, 0);
  const at = (x1, y1, x2, y2) => lines.find((l) => {
    const d = (a, b, c, e) => Math.hypot(a - c, b - e) < 30;
    return (d(l.x1, l.y1, x1, y1) && d(l.x2, l.y2, x2, y2)) || (d(l.x1, l.y1, x2, y2) && d(l.x2, l.y2, x1, y1));
  });
  const near = (v, want, tol) => assert.ok(Math.abs(v - want) < tol, `${v} ≒ ${want}`);
  near(at(150, 150, 750, 150).bow, 2, 0.4);
  near(at(150, 150, 750, 700).bow, 2.95, 0.5);
  for (const l of [at(150, 700, 750, 700), at(150, 700, 750, 150), at(150, 150, 150, 700)]) {
    assert.ok(l.bow < 0.3 && l.wob < 0.2, `まっすぐ ${l.bow} ${l.wob}`);
  }
  const shaky = at(900, 200, 1300, 260);
  assert.ok(shaky.wob > 0.35, `ふるえ ${shaky.wob}`);
});

test('重ね線の束の幅を測る。束の線は、1回ずつ引いた線に入れない', () => {
  const img = paper(1400, 1000);
  for (let k = 0; k < 8; k++) line(img, 100, 200, 700, 190 + k * 3, 1.6);
  for (let k = 0; k < 8; k++) line(img, 100, 600, 700, 575 + k * 7, 1.6);
  const { lines, sets } = Strokes.measureAll(img, Ink);
  assert.strictEqual(sets.length, 2);
  assert.strictEqual(lines.length, 0);
  const [tight, loose] = sets.sort((a, b) => a.y1 - b.y1);
  assert.ok(tight.spread < loose.spread, `${tight.spread} < ${loose.spread}`);
  assert.deepStrictEqual(Strokes.measureAll(paper(300, 200), Ink), { lines: [], sets: [] });
});
