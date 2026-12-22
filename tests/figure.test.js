const test = require('node:test');
const assert = require('node:assert');
const Figure = require('../src/figure.js');

const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('ポーズを解くと、VRM のボーン名と、範囲の中の角度になる', () => {
  for (const p of Figure.POSES) {
    const r = Figure.boneRotations(p);
    assert.ok(Object.keys(r).length > 10, p.id);
    for (const [name, v] of Object.entries(r)) {
      assert.ok(Figure.BONE_NAMES.includes(name), `${p.id}: ${name}`);
      assert.strictEqual(v.length, 3);
      assert.ok(v.every((x) => Number.isFinite(x) && Math.abs(x) <= 180), `${p.id}: ${name}`);
    }
  }
});

test('片側だけ書いたポーズは左右対称になる', () => {
  const r = Figure.boneRotations(Figure.POSE.attention);
  for (const n of ['UpperArm', 'LowerArm', 'UpperLeg', 'LowerLeg', 'Foot']) {
    Figure.mirror(r['left' + n] || [0, 0, 0]).forEach((v, i) => assert.ok(Math.abs(v - (r['right' + n] || [0, 0, 0])[i]) < 0.3, n));
  }
  assert.ok(r.leftUpperArm[2] < -60 && r.rightUpperArm[2] > 60, '腕は下りている');
});

test('jitter で少し違う形になる。書きかえても元のポーズは変わらない', () => {
  const base = Figure.boneRotations(Figure.POSE.run);
  const j = Figure.boneRotations(Figure.POSE.run, 0.5, seq(0.1, 0.9, 0.5, 0.8));
  assert.notDeepStrictEqual(j, base);
  base.leftUpperArm[0] = 999;
  assert.notStrictEqual(Figure.boneRotations(Figure.POSE.run).leftUpperArm[0], 999);
});

test('お題のポーズは、難しさと種類でしぼれる（少なすぎない）', () => {
  assert.ok(Figure.posesFor('easy').every((id) => Figure.POSE[id].lv === 1));
  assert.ok(Figure.posesFor('hard').every((id) => Figure.POSE[id].lv >= 2));
  assert.strictEqual(Figure.posesFor('???', '???').length, Figure.posesFor('normal').length);
  for (const l of Object.keys(Figure.LEVELS)) for (const k of Figure.KINDS) {
    const ids = Figure.posesFor(l, k.id);
    assert.ok(ids.length >= 3 && ids.every((id) => Figure.POSE[id].kind === k.id), `${l} ${k.id}`);
  }
});

test('小物を整える・左右反転する', () => {
  const p = { kind: 'cup', size: null, scale: 1, hand: 'right', at: [-0.1, 0.02, 0.03], q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] };
  assert.strictEqual(Figure.cleanProps([p, { ...p, kind: 'nope' }, { ...p, q: [1, 1, 1, 1] }, { ...p, at: [NaN, 0, 0] }, null]).length, 1);
  assert.deepStrictEqual(Figure.cleanProps('x'), []);
  const m = Figure.mirrorProps([p])[0];
  assert.strictEqual(m.hand, 'left');
  assert.deepStrictEqual(m.at, [0.1, 0.02, 0.03]);
  assert.deepStrictEqual(Figure.mirrorProps([m])[0], Figure.cleanProps([p])[0]);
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
  assert.deepStrictEqual(s.kinds.map((k) => [k.id, k.n, k.avg]), [['move', 3, 1]]);
  assert.deepStrictEqual(s.tags.map((t) => [t.id, t.n]), [['balance', 2], ['angle', 1]]);
  assert.strictEqual(Figure.summary(null).n, 0);
});

test('操作方法：どれもボタンの割り当てと説明があり、知らない名前は標準になる', () => {
  const ACT = [null, 'rotate', 'pan', 'dolly'];
  for (const [id, c] of Object.entries(Figure.CONTROLS)) {
    for (const k of ['left', 'middle', 'right']) assert.ok(ACT.includes(c.buttons[k]), `${id}.${k}`);
    assert.ok(Object.values(c.buttons).includes('rotate'), `${id} は回せる`);
    assert.ok(c.help.length >= 2 && c.label);
  }
  assert.strictEqual(Figure.controlsOf('nope'), Figure.CONTROLS.standard);
  assert.ok(Figure.controlsHelp('mmd')[0].startsWith('右ドラッグ'));
  assert.ok(Figure.controlsHelp('pen').some((s) => s.includes('Ctrl')));
});

test('見方の設定は範囲にそろえる（壊れた値でも使える）', () => {
  assert.deepStrictEqual(Figure.cleanViewSettings(null), { controls: 'standard', quality: 'anime', lightHeight: 45, outline: true });
  assert.deepStrictEqual(Figure.cleanViewSettings({ controls: 'blender', quality: 'rt', lightHeight: 999, outline: false }),
    { controls: 'blender', quality: 'rt', lightHeight: 85, outline: false });
  assert.strictEqual(Figure.cleanViewSettings({ quality: 'ultra', lightHeight: 'x' }).quality, 'anime');
  assert.strictEqual(Figure.qualityOf('fine'), 'anime'); // 前の版の「きれい」
  assert.deepStrictEqual(Object.keys(Figure.QUALITY), ['anime', 'soft', 'real', 'rt', 'fast']);
  assert.strictEqual(Figure.cleanViewSettings({ lightHeight: 'x' }).lightHeight, 45);
  assert.strictEqual(Figure.qualityOf('fast'), 'fast');
});

test('光のプリセット：id が重ならず、範囲の中で、向きと高さから見分けられる', () => {
  const ids = Figure.LIGHTS.map((l) => l.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  for (const l of Figure.LIGHTS) {
    assert.ok(l.light >= -180 && l.light <= 180 && l.height >= 5 && l.height <= 85, l.id);
    assert.strictEqual(Figure.lightPresetOf(l.light, l.height), l.id);
  }
  assert.strictEqual(Figure.lightPresetOf(165 - 360, 30), 'back'); // -195° は 165° と同じ
  assert.strictEqual(Figure.lightPresetOf(10, 50), '');
});

test('自分のポーズ：ボーンのつながりは腰から全部たどれる', () => {
  for (const name of Figure.BONE_NAMES) {
    let n = name, steps = 0;
    while (Figure.BONE_PARENT[n]) { n = Figure.BONE_PARENT[n]; assert.ok(++steps < 15, name); }
    assert.strictEqual(n, 'hips', name);
  }
  for (const name of Figure.BODY_BONES) {
    assert.ok(Figure.jointInfo(name), name);
    assert.strictEqual(Figure.jointInfo(name).axes.length, 3, name);
  }
  assert.strictEqual(Figure.BODY_BONES.length + Figure.FINGER_BONES.length, Figure.BONE_NAMES.length);
  assert.strictEqual(Figure.jointInfo('leftLowerArm').label, '左ひじ');
  assert.strictEqual(Figure.jointInfo('rightUpperLeg').label, '右太もも');
  assert.strictEqual(Figure.jointInfo('nope'), null);
  // 組み込みのポーズで使うボーンは、どれも作れる関節にある
  for (const p of Figure.POSES) for (const b of Object.keys(Figure.boneRotations(p))) assert.ok(Figure.BONE_PARENT[b] !== undefined, `${p.id} ${b}`);
});

test('自分のポーズ：ボーンを整える（知らない名前・壊れた数を外し、角度を回して丸める）', () => {
  const b = Figure.cleanBones({ head: [10.04, 0, 370], hips: [0, 0, 0], foo: [1, 2, 3], neck: [1, 'x', 2], leftHand: [1, 2], chest: ['5', -190, 180] });
  assert.deepStrictEqual(b, { head: [10, 0, 10], chest: [5, 170, -180] });
  assert.deepStrictEqual(Figure.cleanBones(null), {});
  assert.strictEqual(Figure.wrapDeg(-180), -180);
  assert.strictEqual(Figure.wrapDeg(540), -180);
});

test('自分のポーズ：左右反転してうつす', () => {
  const b = { leftUpperArm: [10, 20, -60], leftLowerArm: [0, -30, 0], rightUpperArm: [1, 1, 1], rightHand: [5, 5, 5], head: [0, 10, 5] };
  const m = Figure.mirrorSide(b, 'left');
  assert.deepStrictEqual(m.rightUpperArm, [10, -20, 60]);
  assert.deepStrictEqual(m.rightLowerArm, [0, 30, 0]);
  assert.strictEqual(m.rightHand, undefined); // 左に無いものは右からも消える
  assert.deepStrictEqual(m.leftUpperArm, [10, 20, -60]);
  assert.deepStrictEqual(m.head, [0, 10, 5]);
  const all = Figure.mirrorAll(b);
  assert.deepStrictEqual(all.rightUpperArm, [10, -20, 60]);
  assert.deepStrictEqual(all.leftUpperArm, [1, -1, -1]);
  assert.deepStrictEqual(all.head, [0, -10, -5]);
});

test('自分のポーズ：保存する形を整える', () => {
  assert.deepStrictEqual(Figure.cleanUserPose({ key: 'abc1', name: '  手を  振る ', bones: { head: [1, 2, 3] } }), { key: 'abc1', name: '手を 振る', bones: { head: [1, 2, 3] } });
  assert.strictEqual(Figure.cleanUserPose({ key: 'abc', name: '' }), null);
  assert.strictEqual(Figure.cleanUserPose({ key: 'A B', name: 'x' }), null);
  assert.strictEqual(Figure.cleanUserPose(null), null);
  assert.strictEqual(Figure.cleanUserPose({ key: 'k', name: 'x'.repeat(60) }).name.length, 40);
});

test('手の形：左右の指の骨をそろえて作り、どの形か見分けられる', () => {
  for (const h of Figure.HANDS) {
    for (const side of ['left', 'right']) {
      const b = Figure.handBones(h.id, side);
      assert.strictEqual(Object.keys(b).length, 15, `${h.id} ${side}`);
      for (const n of Object.keys(b)) assert.ok(Figure.FINGER_BONES.includes(n) && n.startsWith(side), n);
      assert.strictEqual(Figure.handShapeOf(Figure.withHand({}, side, h.id), side), h.id, `${h.id} ${side}`);
    }
  }
  // 右は左の左右反転
  assert.deepStrictEqual(Figure.handBones('fist', 'right').rightIndexProximal, Figure.mirror(Figure.handBones('fist', 'left').leftIndexProximal));
  // 片手を変えても、もう片方と体はそのまま
  const b = Figure.withHand(Figure.withHand({ head: [5, 0, 0] }, 'left', 'fist'), 'right', 'point');
  assert.deepStrictEqual(b.head, [5, 0, 0]);
  assert.strictEqual(Figure.handShapeOf(b, 'left'), 'fist');
  assert.strictEqual(Figure.handShapeOf(b, 'right'), 'point');
  // 何もしていない手は「まっすぐ」。指を1本だけ変えたら、どれでもない
  assert.strictEqual(Figure.handShapeOf({}, 'left'), 'flat');
  assert.strictEqual(Figure.handShapeOf({ ...b, leftIndexDistal: [0, 0, -10] }, 'left'), '');
  assert.strictEqual(Figure.handBones('nope', 'left'), null);
  // 反対側にうつすと手の形もうつる
  assert.strictEqual(Figure.handShapeOf(Figure.mirrorSide(b, 'left'), 'right'), 'fist');
});
