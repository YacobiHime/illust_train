const test = require('node:test');
const assert = require('node:assert');
const Figure = require('../src/figure.js');

const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('ポーズは id が重ならず、使うボーン名は VRM の名前になる', () => {
  const ids = Figure.POSES.map((p) => p.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  const VRM = new Set(['hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
    ...['Shoulder', 'UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot', 'Toes'].flatMap((b) => ['left' + b, 'right' + b])]);
  for (const p of Figure.POSES) {
    assert.ok(p.label && p.tip, p.id);
    const r = Figure.boneRotations(p);
    for (const [name, v] of Object.entries(r)) {
      assert.ok(VRM.has(name), `${p.id}: ${name}`);
      assert.strictEqual(v.length, 3);
      assert.ok(v.every((x) => Number.isFinite(x) && Math.abs(x) <= 180), `${p.id}: ${name}`);
    }
  }
});

test('右側を書かないところは左を反転して使う', () => {
  const r = Figure.boneRotations(Figure.POSE.stand);
  assert.deepStrictEqual(r.leftUpperArm, [0, 0, -72]);
  assert.deepStrictEqual(r.rightUpperArm, [0, -0, 72]);
  assert.deepStrictEqual(r.rightLowerArm, [0, 8, -0]);
  // R を書いたポーズはそちらを使う
  const w = Figure.boneRotations(Figure.POSE.walk);
  assert.deepStrictEqual(w.rightUpperLeg, [16, 0, 0]);
});

test('jitter で少し動かしても、元から8度×jitter 以内', () => {
  const base = Figure.boneRotations(Figure.POSE.run);
  const j = Figure.boneRotations(Figure.POSE.run, 0.5, seq(0, 1, 0.5, 0.9));
  for (const k of Object.keys(base)) base[k].forEach((v, i) => assert.ok(Math.abs(j[k][i] - v) <= 4, k));
});

test('ランダムな角度は難しさの範囲に入る', () => {
  for (let i = 0; i < 200; i++) {
    const rng = Math.random;
    const e = Figure.randomView('easy', rng);
    assert.ok(e.pitch >= -8 && e.pitch <= 15);
    assert.ok([50, 85].includes(e.lens));
    assert.ok(e.yaw >= -180 && e.yaw < 180);
    assert.ok(Math.abs(e.yaw) <= 60 || Math.abs(e.yaw) >= 140, String(e.yaw));
    const h = Figure.randomView('hard', rng);
    assert.ok(h.pitch >= -55 && h.pitch <= 65);
    assert.ok([24, 35].includes(h.lens));
  }
  // 知らない難しさは「ふつう」
  const n = Figure.randomView('???', seq(0.5));
  assert.ok([35, 50].includes(n.lens));
});

test('次のポーズは直前と違う', () => {
  for (let i = 0; i < 50; i++) assert.notStrictEqual(Figure.pickPose(Math.random, 'walk'), 'walk');
  assert.strictEqual(Figure.pickPose(seq(0), 'x', ['stand']), 'stand');
});

test('角度を言葉にする', () => {
  assert.strictEqual(Figure.describe({ yaw: 0, pitch: 0, lens: 50 }), '正面・目の高さ・標準');
  assert.strictEqual(Figure.describe({ yaw: 40, pitch: 20, lens: 24 }), '左ななめ前・見下ろし・広角（パース強め）');
  assert.strictEqual(Figure.describe({ yaw: -100, pitch: -20, lens: 85 }), '右横・あおり・望遠（パース弱め）');
  assert.strictEqual(Figure.describe({ yaw: 179, pitch: 50, lens: 35 }), '後ろ・真上に近い見下ろし・やや広角');
});

test('焦点距離から画角', () => {
  assert.ok(Math.abs(Figure.lensFov(50) - 26.99) < 0.05);
  assert.ok(Figure.lensFov(24) > Figure.lensFov(85));
});

test('記録を整える', () => {
  const r = Figure.cleanRecord({ pose: 'walk', yaw: 400, pitch: -20.4, lens: 35, level: 'hard', show: 'memory', model: 'uniform', sec: 120, score: 2, tags: ['balance', 'x', 'balance'] }, '2026-12-17');
  assert.deepStrictEqual(r, { date: '2026-12-17', pose: 'walk', yaw: 180, pitch: -20, lens: 35, level: 'hard', show: 'memory', model: 'uniform', sec: 120, score: 2, tags: ['balance'] });
  const d = Figure.cleanRecord({ pose: 'stand', yaw: 0, pitch: 0, lens: 33, level: '?', show: '?', model: '?', score: 1 }, 'd');
  assert.strictEqual(d.lens, 50);
  assert.strictEqual(d.level, 'normal');
  assert.strictEqual(d.show, 'look');
  assert.strictEqual(d.model, 'study');
  assert.strictEqual(Figure.cleanRecord({ pose: 'run', yaw: 0, pitch: 0, score: 0, model: 'custom' }, 'd').model, 'custom');
  assert.strictEqual(Figure.cleanRecord({ pose: 'nope', yaw: 0, pitch: 0, score: 1 }, 'd'), null);
  assert.strictEqual(Figure.cleanRecord({ pose: 'stand', yaw: 0, pitch: 0, score: 5 }, 'd'), null);
  assert.strictEqual(Figure.cleanRecord(null, 'd'), null);
});

test('まとめ：ポーズごとの数と点、多いずれ', () => {
  const s = Figure.summary([
    { pose: 'walk', score: 2, tags: ['balance'] },
    { pose: 'walk', score: 0, tags: ['balance', 'angle'] },
    { pose: 'run', score: 1, tags: [] },
    { pose: 'gone', score: 2, tags: ['zzz'] },
  ]);
  assert.strictEqual(s.n, 4);
  assert.strictEqual(s.good, 2);
  assert.deepStrictEqual(s.poses.map((p) => [p.id, p.n, p.avg]), [['walk', 2, 1], ['run', 1, 1]]);
  assert.deepStrictEqual(s.tags.map((t) => [t.id, t.n]), [['balance', 2], ['angle', 1]]);
  assert.strictEqual(Figure.summary(null).n, 0);
});
