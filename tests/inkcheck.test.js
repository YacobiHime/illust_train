'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Ink = require('../src/inkcheck.js');

// ---- テスト用の画像（白い紙に黒いペン） ----
function paper(w, h, transparent = false) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = 255;
    data[i + 3] = transparent ? 0 : 255;
  }
  return { width: w, height: h, data };
}
function dot(img, x, y, r) {
  for (let yy = Math.floor(y - r); yy <= Math.ceil(y + r); yy++) {
    for (let xx = Math.floor(x - r); xx <= Math.ceil(x + r); xx++) {
      if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
      if ((xx + 0.5 - x) ** 2 + (yy + 0.5 - y) ** 2 > r * r) continue;
      const i = (yy * img.width + xx) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 20;
      img.data[i + 3] = 255;
    }
  }
}
/** 楕円を描く。wobble(phi) で半径を変えられる */
function ellipse(img, cx, cy, a, b, deg, pen = 1.2, wobble = () => 0) {
  const th = (deg * Math.PI) / 180;
  const steps = Math.ceil((a + b) * 8);
  for (let k = 0; k < steps; k++) {
    const phi = (k / steps) * 2 * Math.PI;
    const w = 1 + wobble(phi);
    const lx = a * w * Math.cos(phi), ly = b * w * Math.sin(phi);
    dot(img, cx + lx * Math.cos(th) - ly * Math.sin(th), cy + lx * Math.sin(th) + ly * Math.cos(th), pen);
  }
}
/** 線を描く。off(t) で横にずらす（t は 0〜1） */
function line(img, x1, y1, x2, y2, pen = 1.2, off = () => 0) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
  const steps = Math.ceil(len * 3);
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const o = off(t);
    dot(img, x1 + (x2 - x1) * t + nx * o, y1 + (y2 - y1) * t + ny * o, pen);
  }
}
const all = (img) => ({ x: 0, y: 0, w: img.width, h: img.height });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} と ${b} の差が ${tol} より大きい`);

test('連立一次方程式と分位点', () => {
  assert.deepStrictEqual(Ink.solve([[2, 1], [1, 3]], [3, 5]).map((v) => Math.round(v * 1e9) / 1e9), [0.8, 1.4]);
  assert.strictEqual(Ink.solve([[1, 2], [2, 4]], [1, 2]), null);
  assert.strictEqual(Ink.median([5, 1, 3]), 3);
  assert.strictEqual(Ink.quantile(Float64Array.from([0, 10]), 0.25), 2.5);
});

test('インクの点：白い紙・透明な背景・何も描いていない範囲', () => {
  const img = paper(40, 30);
  line(img, 5, 15, 35, 15, 1);
  const p = Ink.inkPoints(img, all(img));
  assert.ok(p.xs.length > 40, `点の数 ${p.xs.length}`);
  assert.ok(p.ys.every((y) => y > 13 && y < 17));
  // 透明な背景に描いた線（SAI2 で背景を消して書き出したとき）
  const tr = paper(40, 30, true);
  line(tr, 5, 15, 35, 15, 1);
  assert.strictEqual(Ink.inkPoints(tr, all(tr)).xs.length, p.xs.length);
  // 何も描いていない範囲
  assert.strictEqual(Ink.inkPoints(img, { x: 0, y: 0, w: 40, h: 8 }).xs.length, 0);
  assert.strictEqual(Ink.threshold(paper(10, 10)), null);
});

test('楕円：きれいな楕円は、中心・半径・向きが合い、形のずれが小さい', () => {
  const img = paper(260, 200);
  ellipse(img, 130, 100, 90, 45, 25);
  const m = Ink.measureBox(img, all(img), 'ellipse');
  assert.ok(m && m.kind === 'ellipse');
  near(m.cx, 130, 1, '中心x');
  near(m.cy, 100, 1, '中心y');
  near(m.a, 90, 2, '長い半径');
  near(m.b, 45, 2, '短い半径');
  near(((m.th % 180) + 180) % 180, 25, 2, '向き');
  assert.ok(m.err < 1, `形のずれ ${m.err}`);
  assert.ok(m.cover > 0.95, `一周 ${m.cover}`);
  // 自動で判定しても楕円
  assert.strictEqual(Ink.measureBox(img, all(img)).kind, 'ellipse');
});

test('楕円：でこぼこな楕円は形のずれが大きく、2周がずれていると重ねの幅が大きい', () => {
  const good = paper(260, 200);
  ellipse(good, 130, 100, 80, 50, 0);
  const lumpy = paper(260, 200);
  ellipse(lumpy, 130, 100, 80, 50, 0, 1.2, (phi) => 0.06 * Math.sin(3 * phi));
  const g = Ink.measureBox(good, all(good), 'ellipse');
  const l = Ink.measureBox(lumpy, all(lumpy), 'ellipse');
  assert.ok(l.err > g.err * 3 && l.err > 2, `でこぼこ ${l.err} / きれい ${g.err}`);

  const loose = paper(260, 200);
  ellipse(loose, 130, 100, 80, 50, 0);
  ellipse(loose, 132, 101, 84, 53, 0);
  const s = Ink.measureBox(loose, all(loose), 'ellipse');
  assert.ok(s.spread > g.spread * 1.8, `重ねの幅 ${s.spread} / 1周 ${g.spread}`);
});

test('楕円：表の枠の線が少し入っていても、楕円に合わせる', () => {
  const img = paper(220, 140);
  // 枠（楕円が上下の線に接している）
  line(img, 5, 20, 215, 20, 1);
  line(img, 5, 120, 215, 120, 1);
  line(img, 30, 15, 30, 125, 1);
  ellipse(img, 110, 70, 70, 50, 0);
  const m = Ink.measureBox(img, { x: 20, y: 10, w: 180, h: 120 }, 'ellipse');
  assert.ok(m, '楕円が見つからない');
  near(m.cx, 110, 2, '中心x');
  near(m.cy, 70, 2, '中心y');
  near(m.a, 70, 3, '長い半径');
  near(m.b, 50, 3, '短い半径');
  assert.ok(m.err < 2, `形のずれ ${m.err}`);
});

test('直線：まっすぐ・弓なり・がたつき・重ね線', () => {
  const straight = paper(300, 120);
  line(straight, 20, 30, 280, 90);
  const s = Ink.measureBox(straight, all(straight));
  assert.strictEqual(s.kind, 'line');
  near(s.len, Math.hypot(260, 60), 4, '長さ');
  assert.ok(s.bow < 0.4 && s.wob < 0.4, `まっすぐ：曲がり ${s.bow} ぶれ ${s.wob}`);

  const bowed = paper(300, 120);
  line(bowed, 20, 60, 280, 60, 1.2, (t) => 13 * (1 - (2 * t - 1) ** 2)); // 真ん中が13ふくらむ
  const b = Ink.measureBox(bowed, all(bowed), 'line');
  near(b.bowPx, 13, 2, '弓なりの量');
  assert.ok(b.wob < 0.5, `弓なりでもがたつきは小さい ${b.wob}`);

  const wobbly = paper(300, 120);
  line(wobbly, 20, 60, 280, 60, 1.2, (t) => 3 * Math.sin(t * 40));
  const w = Ink.measureBox(wobbly, all(wobbly), 'line');
  assert.ok(w.wob > s.wob * 3 && w.wobPx > 1, `がたつき ${w.wobPx}px`);

  const bundle = paper(300, 120);
  for (const o of [-3, -1, 0, 2, 4]) line(bundle, 20, 60 + o, 280, 60 + o);
  const u = Ink.measureBox(bundle, all(bundle), 'line');
  assert.ok(u.spreadPx > s.spreadPx + 3, `重ね線の幅 ${u.spreadPx} / 1本 ${s.spreadPx}`);
});

test('画像全体から離れている線を探す（小さな点や紙の枠は数えない）', () => {
  const img = paper(400, 300);
  ellipse(img, 90, 80, 60, 35, 10);
  ellipse(img, 280, 90, 50, 50, 0);
  line(img, 40, 220, 360, 250);
  dot(img, 200, 160, 2); // ゴースティング線の点のような小さなもの
  line(img, 2, 2, 397, 2, 0.8); // 紙全体の枠
  line(img, 2, 297, 397, 297, 0.8);
  line(img, 2, 2, 2, 297, 0.8);
  line(img, 397, 2, 397, 297, 0.8);
  const r = Ink.autoMeasure(img);
  const kinds = r.items.map((i) => i.kind).sort();
  assert.deepStrictEqual(kinds, ['ellipse', 'ellipse', 'line']);
  const circle = r.items.find((i) => i.kind === 'ellipse' && i.cx > 200);
  near(circle.a, 50, 2, '円の半径');
  assert.ok(r.items.every((i) => i.box && i.box.w > 0));
  // 何も描いていない紙
  assert.deepStrictEqual(Ink.autoMeasure(paper(50, 50)), { items: [], skipped: 0 });
});

test('同じ画像なら毎回同じ結果', () => {
  const img = paper(200, 160);
  ellipse(img, 100, 80, 60, 40, 30, 1.2, (phi) => 0.03 * Math.cos(2 * phi));
  const a = Ink.measureBox(img, all(img), 'ellipse');
  const b = Ink.measureBox(img, all(img), 'ellipse');
  assert.strictEqual(a.err, b.err);
  assert.strictEqual(a.cx, b.cx);
});

test('紙いっぱいの大きな楕円も探す。四角い枠は楕円にしない', () => {
  const img = paper(300, 220);
  ellipse(img, 150, 110, 128, 85, 0);
  const r = Ink.autoMeasure(img);
  assert.strictEqual(r.items.length, 1);
  assert.strictEqual(r.items[0].kind, 'ellipse');

  const box = paper(300, 220);
  line(box, 60, 40, 240, 40); line(box, 240, 40, 240, 180); line(box, 240, 180, 60, 180); line(box, 60, 180, 60, 40);
  assert.ok(Ink.autoMeasure(box).items.every((i) => i.kind !== 'ellipse'));
});

test('楕円の表：枠ごと囲んでも、枠の線を除いて測る。自動では表全体を楕円にしない', () => {
  const img = paper(520, 240);
  for (const y of [20, 220]) line(img, 10, y, 510, y, 1.5);
  for (const x of [10, 250, 510]) line(img, x, 20, x, 220, 1.5);
  ellipse(img, 130, 120, 115, 97, 0, 1.5); // 4辺に接する
  ellipse(img, 380, 120, 125, 70, 0, 1.5, (p) => 0.05 * Math.sin(3 * p));
  const clean = paper(520, 240);
  ellipse(clean, 130, 120, 115, 97, 0, 1.5);
  const ref = Ink.measureBox(clean, { x: 5, y: 15, w: 250, h: 210 }, 'ellipse');
  const m = Ink.measureBox(img, { x: 5, y: 15, w: 245, h: 210 }, 'ellipse');
  near(m.cx, 130, 1.5, '中心x');
  near(m.cy, 120, 1.5, '中心y');
  near(m.a, 115, 2, '長い半径');
  assert.ok(m.err < ref.err + 0.6, `枠ありの形のずれ ${m.err} / 枠なし ${ref.err}`);
  assert.ok(m.spread < ref.spread * 1.5, `枠ありの重ねの幅 ${m.spread} / 枠なし ${ref.spread}`);
  assert.ok(m.cover > 0.95, `枠の下に隠れたところは欠けに数えない ${m.cover}`);
  // 自動で囲んでも同じ（でこぼこの楕円は、きれいな楕円より形のずれが大きい）
  const m2 = Ink.measureBox(img, { x: 245, y: 15, w: 270, h: 210 });
  assert.strictEqual(m2.kind, 'ellipse');
  assert.ok(m2.err > m.err * 2, `でこぼこ ${m2.err} / きれい ${m.err}`);
  // 自動では：枠から離れた楕円は測り、表の枠そのものは楕円として出さない
  const r = Ink.autoMeasure(img);
  assert.strictEqual(r.items.length, 2);
  assert.ok(r.items.every((it) => it.kind === 'ellipse' && it.box.w < 300), JSON.stringify(r.items.map((it) => it.box)));
  assert.strictEqual(r.skipped, 1);
  // 楕円が枠にくっついていると、自動では測らない（1つずつ囲む）
  const glued = paper(520, 240);
  for (const y of [20, 220]) line(glued, 10, y, 510, y, 1.5);
  for (const x of [10, 250, 510]) line(glued, x, 20, x, 220, 1.5);
  ellipse(glued, 130, 120, 119, 99, 0, 1.5);
  ellipse(glued, 380, 120, 128, 70, 0, 1.5);
  const g = Ink.autoMeasure(glued);
  assert.ok(g.items.every((it) => it.box.w < 300), `表全体を楕円にした: ${JSON.stringify(g.items.map((it) => [it.box, it.err]))}`);
  assert.ok(g.skipped >= 1);
});

test('細い楕円は、平らなところがあっても枠と間違えない', () => {
  const img = paper(300, 80);
  ellipse(img, 150, 40, 130, 14, 0, 1.2);
  const m = Ink.measureBox(img, { x: 15, y: 22, w: 270, h: 36 }, 'ellipse');
  assert.ok(m, '細い楕円が測れない');
  near(m.b, 14, 1.5, '短い半径');
  assert.ok(m.cover > 0.9, `一周 ${m.cover}`);
});

test('くっついた楕円の列は、まとめて1つの楕円にしない', () => {
  const img = paper(900, 220);
  ellipse(img, 150, 110, 120, 85, 0, 1.8);
  ellipse(img, 388, 110, 120, 80, 0, 1.8); // 1つ目と接する
  ellipse(img, 628, 110, 122, 70, 0, 1.8); // 2つ目と接する
  ellipse(img, 820, 110, 50, 50, 0, 1.8); // 離れている
  const r = Ink.autoMeasure(img);
  assert.strictEqual(r.items.length, 1, JSON.stringify(r.items.map((it) => [it.box, it.a, it.b])));
  near(r.items[0].cx, 820, 2, '離れた円の中心');
  assert.strictEqual(r.skipped, 1);
});

test('斜めの直線を囲んで、となりの線が入っても直線として測る', () => {
  const img = paper(600, 500);
  line(img, 100, 100, 400, 400, 2);
  line(img, 160, 100, 460, 400, 2);
  const m = Ink.measureBox(img, { x: 95, y: 95, w: 310, h: 310 });
  assert.strictEqual(m.kind, 'line');
  near(Math.min(m.x1, m.x2), 100, 4, '始まり');
  near(Math.max(m.x1, m.x2), 400, 4, '終わり');
  assert.ok(m.wob < 0.5, `ぶれ ${m.wob}`);
  // 楕円の一部が入っていても、楕円は楕円のまま
  const e = paper(400, 300);
  ellipse(e, 200, 150, 150, 60, 20, 2, (p) => 0.04 * Math.sin(3 * p));
  line(e, 10, 280, 390, 250, 2);
  assert.strictEqual(Ink.measureBox(e, { x: 40, y: 60, w: 320, h: 180 }).kind, 'ellipse');
});
