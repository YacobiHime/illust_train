const test = require('node:test');
const assert = require('node:assert');
const Solve = require('../src/pose-solve.js');
const { POSES, KINDS } = require('../src/poses.js');
const Figure = require('../src/figure.js');
const Thumb = require('../src/pose-thumb.js');
const { Q, V3 } = Solve;

const rngOf = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const other = (s) => (s === 'L' ? 'R' : 'L');
const partOf = (set, s) => (set || {})[s] || (set || {})[other(s)] || null;

test('ポーズは100こ。種類・難しさ・見るところがそろっていて、名前も重ならない', () => {
  assert.strictEqual(POSES.length, 100);
  assert.strictEqual(new Set(POSES.map((p) => p.id)).size, 100);
  assert.strictEqual(new Set(POSES.map((p) => p.label)).size, 100);
  for (const k of KINDS) assert.ok(POSES.filter((p) => p.kind === k.id).length >= 5, k.label);
  for (const p of POSES) {
    assert.ok(KINDS.some((k) => k.id === p.kind), p.id);
    assert.ok([1, 2, 3].includes(p.lv) && p.tip.length > 10, p.id);
  }
  // 前の版からあるもの（記録や設定に名前が残っている）
  for (const id of ['stand', 'contrapposto', 'walk', 'run', 'chair', 'hugknees', 'squat', 'wave', 'lookback', 'stretch', 'reach', 'jump', 'kick']) assert.ok(Figure.POSE[id], id);
});

test('どのポーズも、手足が届き、足は床に着き、関節は曲がる範囲に収まる', () => {
  for (const p of POSES) {
    const { check: c, P } = Solve.solve(p);
    for (const [k, v] of Object.entries(c.miss)) assert.ok(v < 0.005, `${p.id}: ${k} が ${(v * 100).toFixed(1)}cm 届かない`);
    for (const s of ['L', 'R']) {
      assert.ok(c.knee[s] <= 160 && c.elbow[s] <= 166, `${p.id}: ひざ ${c.knee[s]}・ひじ ${c.elbow[s]}`);
      const g = partOf(p.leg, s);
      if (g && g.at && !g.on && !g.y && !p.air) {
        const toe = P[`${s === 'L' ? 'left' : 'right'}Toes`][1];
        assert.ok(Math.abs(toe - Solve.STD.leftToes[1]) < 0.045, `${p.id}: ${s} のつま先の高さ ${toe}`);
      }
    }
    assert.ok(Object.values(P).flat().every(Number.isFinite), p.id);
  }
});

test('立つポーズは、体重の乗る足の上に重心が来る', () => {
  for (const p of POSES.filter((x) => x.kind === 'stand')) {
    const { com, goal } = Solve.solve(p).check;
    if (goal && !p.at) assert.ok(Math.hypot(goal[0] - com[0], goal[2] - com[2]) < 0.012, p.id);
  }
});

test('少し変えても、ひざやひじは逆に曲がらない', () => {
  const rng = rngOf(7);
  const twist = (q, ax) => { let a = (2 * Math.atan2(V3.dot(q, ax), q[3]) * 180) / Math.PI; if (a > 180) a -= 360; if (a < -180) a += 360; return a; };
  const legs = (r) => ['left', 'right'].map((s) => twist(Q.mul(Q.inv(r.W.hips), r.W[`${s}UpperLeg`]), [0, -1, 0]));
  for (const p of POSES) {
    const base = legs(Solve.solve(p));
    for (let i = 0; i < 6; i++) {
      legs(Solve.solve(p, Solve.STD, { jitter: 0.6, rng })).forEach((t, j) => {
        const d = Math.abs(t - base[j]);
        assert.ok(Math.min(d, 360 - d) < 60, `${p.id}: 太ももの向きが ${d} 度変わる`);
      });
    }
  }
});

test('体の大きさが違うモデルでも、足が床に着く', () => {
  const tall = Object.fromEntries(Object.entries(Solve.STD).map(([n, v]) => [n, v.map((x) => x * 1.25)]));
  for (const id of ['stand', 'walk', 'chair', 'squat', 'archery']) {
    const r = Solve.solve(Figure.POSE[id], tall);
    assert.ok(Object.values(r.check.miss).every((v) => v < 0.01), id);
    assert.ok(Math.min(r.P.leftToes[1], r.P.rightToes[1]) < 0.021 * 1.25 + 0.03, id);
  }
});

test('小物：どれも保存できる形で、小さな絵と 3D の両方に形がある', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/figure-props.js'), 'utf8');
  for (const p of POSES) {
    const { props } = Solve.solve(p);
    assert.strictEqual(Figure.cleanProps(props).length, props.length, p.id);
    if (p.seat) assert.ok(props.some((x) => x.kind === 'chair'), p.id);
    for (const g of props) {
      assert.ok(Thumb.KINDS.includes(g.kind), g.kind);
      assert.match(src, new RegExp(`^    ${g.kind}(\\(|:)`, 'm'), g.kind);
    }
  }
});

test('小さな絵：左右の手足と顔が見えていて、はみ出さない', () => {
  for (const p of POSES) {
    const s = Figure.poseShape(p);
    const { data, seen, w, h } = Thumb.paint(s.bones, { props: s.props, air: p.air, w: 96, h: 120, yaw: Thumb.bestYaw(s.bones, s.props) });
    assert.ok(seen.left > 60 && seen.right > 60, `${p.id}: ${JSON.stringify(seen)}`);
    for (let x = 0; x < w; x++) assert.ok(data[x * 4 + 3] !== 255 && data[((h - 1) * w + x) * 4 + 3] !== 255, p.id);
  }
});
