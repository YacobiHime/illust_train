// 頭の角度ドリルのお題の選び方とまとめのテスト
const test = require('node:test');
const assert = require('node:assert');
const HD = require('../src/headdrill.js');
const Guide = require('../src/guide.js');

test('向きの分け方と言葉', () => {
  assert.strictEqual(HD.bucket({ yaw: 0, pitch: 0 }), 'F:lv');
  assert.strictEqual(HD.bucket({ yaw: 35, pitch: 20 }), 'R1:up');
  assert.strictEqual(HD.bucket({ yaw: -60, pitch: -15 }), 'L2:dn');
  assert.strictEqual(HD.bucket({ yaw: 85, pitch: 5 }), 'R3:lv');
  assert.strictEqual(HD.bucketLabel('L2:dn'), '左・深い斜め・下向き');
  assert.strictEqual(HD.describe({ yaw: 40, pitch: -15, roll: 10 }), '右へ40°・下へ15°・左に10°かしげる');
  assert.strictEqual(HD.describe({ yaw: 0, pitch: 20, roll: 0 }), '正面・上へ20°');
  // 言葉の向きがガイドの絵と合っている：右へ向くと鼻が右、左にかしげると頭のてっぺんが左
  const h = Guide.head({ yaw: 40, pitch: 0, roll: 0, persp: 0, cx: 0, cy: 0, scale: 100 });
  const nose = h.lines.find((l) => l.kind === 'nose').points;
  assert.ok(nose[1][0] > nose[0][0]);
  const top = Guide.project(Guide.apply(Guide.rotation(0, 0, 20), [0, 1, 0]), { cx: 0, cy: 0, scale: 100, D: Infinity });
  assert.ok(top[0] < 0, '左にかしげると、てっぺんが画面の左');
});

test('お題は難しさの範囲の中で、5°きざみ、ほぼ正面は出ない', () => {
  const rnd = HD.rng(1);
  for (const level of Object.keys(HD.LEVELS)) {
    const L = HD.LEVELS[level];
    for (let i = 0; i < 300; i++) {
      const a = HD.pick(level, [], rnd);
      assert.ok(Math.abs(a.yaw) <= L.yaw && Math.abs(a.pitch) <= L.pitch && Math.abs(a.roll) <= L.roll, JSON.stringify(a));
      assert.ok(a.yaw % 5 === 0 && a.pitch % 5 === 0 && a.roll % 5 === 0);
      assert.ok(Math.abs(a.yaw) >= 15 || Math.abs(a.pitch) >= 10, JSON.stringify(a));
      if (level === 'easy') assert.strictEqual(a.roll, 0);
    }
  }
});

test('苦手な向きが出やすく、得意な向きは出にくい', () => {
  // 右向きはいつも「合っていた」、左向きはいつも「大きくずれた」
  const history = [];
  for (let i = 0; i < 40; i++) {
    history.push({ yaw: 40, pitch: 0, roll: 0, score: 2 }, { yaw: 60, pitch: 20, roll: 0, score: 2 }, { yaw: 30, pitch: -20, roll: 0, score: 2 });
    history.push({ yaw: -40, pitch: 0, roll: 0, score: 0 }, { yaw: -60, pitch: 20, roll: 0, score: 0 }, { yaw: -30, pitch: -20, roll: 0, score: 0 });
  }
  const rnd = HD.rng(7);
  let left = 0, right = 0;
  for (let i = 0; i < 2000; i++) {
    const a = HD.pick('easy', history, rnd);
    if (a.yaw < -15) left++;
    if (a.yaw > 15) right++;
  }
  assert.ok(left > right * 2, `左 ${left} / 右 ${right}`);
});

test('同じ向きは続けて出にくい', () => {
  const rnd = HD.rng(3);
  let same = 0;
  let last = HD.pick('normal', [], rnd);
  for (let i = 0; i < 1000; i++) {
    const a = HD.pick('normal', [], rnd, last);
    if (HD.bucket(a) === HD.bucket(last)) same++;
    last = a;
  }
  assert.ok(same < 120, `続いた回数 ${same}`);
});

test('まとめ：平均・苦手な向き・多いずれ', () => {
  const recs = [
    { yaw: -60, pitch: 20, roll: 0, score: 0, tags: ['turn-less', 'tilt-less'] },
    { yaw: -65, pitch: 25, roll: 0, score: 1, tags: ['turn-less'] },
    { yaw: 30, pitch: 0, roll: 0, score: 2, tags: [] },
    { yaw: 35, pitch: 0, roll: 0, score: 2, tags: [] },
    { yaw: 70, pitch: -30, roll: 0, score: 0, tags: ['features'] }, // 1回だけなので苦手には出さない
  ];
  const s = HD.summary(recs);
  assert.strictEqual(s.n, 5);
  assert.strictEqual(s.avg, 1);
  assert.deepStrictEqual(s.weak.map((w) => w.key), ['L2:up']);
  assert.strictEqual(s.weak[0].avg, 0.5);
  assert.deepStrictEqual(s.tags.map((t) => [t.id, t.n]), [['turn-less', 2], ['tilt-less', 1], ['features', 1]]);
  assert.ok(s.tags[0].tip.length > 0);
  assert.ok(Number.isNaN(HD.summary([]).avg));
});

test('ずれの種類：反対向きは後から選んだ方、知らないものは除く', () => {
  assert.deepStrictEqual(HD.cleanTags(['turn-less', 'x', 'turn-more', 'turn-more', 'roll']), ['turn-more', 'roll']);
  for (const t of HD.TAGS) if (t.pair) assert.strictEqual(HD.TAG[t.pair].pair, t.id);
});

test('届いた記録をととのえる', () => {
  const r = HD.cleanRecord({ yaw: '40.4', pitch: -15, roll: 0, level: 'zzz', show: 'flash', sec: 60, score: 1, tags: ['roll', 'bad'] }, '2026-12-13');
  assert.deepStrictEqual(r, { date: '2026-12-13', yaw: 40, pitch: -15, roll: 0, level: 'normal', show: 'flash', sec: 60, score: 1, tags: ['roll'] });
  assert.strictEqual(HD.cleanRecord({ yaw: 10, pitch: 0, roll: 0, score: 5 }, 'd'), null);
  assert.strictEqual(HD.cleanRecord({ yaw: 'x', pitch: 0, roll: 0, score: 1 }, 'd'), null);
  assert.strictEqual(HD.cleanRecord({ yaw: 999, pitch: 0, roll: 0, score: 2 }, 'd').yaw, 180);
});
