const test = require('node:test');
const assert = require('node:assert');

global.Figure = require('../src/figure.js');
const PI = require('../src/pose-import.js');

// テスト用に作った VPD（数値は適当。配布されているファイルは使わない）
function vpd(bones, model = 'テスト人形.osm') {
  const body = bones.map(([name, t, q], i) => `Bone${i}{${name}\r\n  ${t.join(',')};\t\t// trans x,y,z\r\n  ${q.join(',')};\t\t// Quaternion x,y,z,w\r\n}\r\n`).join('\r\n');
  return `Vocaloid Pose Data file\r\n\r\n${model};\t\t// 親ファイル名\r\n${bones.length};\t\t// 総ポーズボーン数\r\n\r\n${body}`;
}
const ID = [0, 0, 0, 1];
const O = [0, 0, 0];
const near = (a, b, tol = 0.5) => a.every((v, i) => Math.abs(v - b[i]) < tol);

test('オイラー角と四元数を行き来できる', () => {
  for (const r of [[10, 20, 30], [-80, 5, 0], [0, -45, 120]]) {
    assert.ok(near(PI.toEuler(PI.fromEuler(r)), r, 1e-6));
  }
});

test('VPD を読む：右手系に直し、半角の数字や IK の書き方をそろえる', () => {
  const v = PI.parseVpd(vpd([['センター', [1, 2, 3], ID], ['左親指1', O, [0.1, 0.2, 0.3, 0.927]], ['右足IK', O, ID]]));
  assert.strictEqual(v.model, 'テスト人形');
  assert.deepStrictEqual(v.bones['センター'].t, [1, 2, -3]);
  assert.ok(v.bones['左親指１'], '半角の数字は全角に');
  assert.ok(v.bones['右足ＩＫ'], 'IK は全角に');
  const q = v.bones['左親指１'].q;
  assert.ok(q[0] < 0 && q[1] < 0 && q[2] > 0, '回転の x・y を反転');
  assert.throws(() => PI.parseVpd('hello'));
});

test('何も動かしていない VPD は、腕を下げた形（A ポーズ）になる', () => {
  const p = PI.vpdToPose(PI.parseVpd(vpd([['センター', O, ID], ['左腕', O, ID], ['右腕', O, ID]])));
  assert.strictEqual(p.kind, 'body');
  assert.ok(near(p.bones.leftUpperArm, [0, 0, -PI.STD.armDown]));
  assert.ok(near(p.bones.rightUpperArm, [0, 0, PI.STD.armDown]));
  assert.strictEqual(p.bones.leftUpperLeg, undefined);
});

test('足ＩＫ を前に出して腰を下げた VPD は、IK を解いて座った脚になる', () => {
  const p = PI.vpdToPose(PI.parseVpd(vpd([
    ['センター', [0, -4.5, 0], ID],
    ['左足ＩＫ', [0, 0, -4.5], ID], ['右足ＩＫ', [0, 0, -4.5], ID], // MMD では −Z が前
  ])));
  assert.deepStrictEqual(p.ik, { left: true, right: true });
  for (const s of ['left', 'right']) {
    const up = p.bones[`${s}UpperLeg`], knee = p.bones[`${s}LowerLeg`];
    assert.ok(up[0] < -60 && up[0] > -110, `${s} 太ももを前に上げる: ${up}`);
    assert.ok(knee[0] > 60 && knee[0] < 120, `${s} ひざを曲げる: ${knee}`);
  }
});

test('IK を動かしていなければ、太もも・ひざの回転をそのまま使う', () => {
  const knee = PI.fromEuler([0, 0, 0]);
  const p = PI.vpdToPose(PI.parseVpd(vpd([['左ひざ', O, [-0.2588, 0, 0, 0.9659]], ['左足ＩＫ', O, ID], ['左足', O, knee]])));
  assert.strictEqual(p.ik.left, false);
  assert.ok(near(p.bones.leftLowerLeg, [30, 0, 0]), '回転の x は反転して読む');
});

test('指だけの VPD は「手の形」。右手は左手にうつして覚える', () => {
  const curl = [0, 0, -0.5, 0.866]; // MMD で z −60°
  const p = PI.vpdToPose(PI.parseVpd(vpd([['右人指１', O, curl], ['右人指２', O, curl]])));
  assert.strictEqual(p.kind, 'hand');
  assert.deepStrictEqual(p.sides, ['right']);
  const left = PI.leftHandOf(p.bones, 'right');
  assert.ok(Object.keys(left).every((n) => n.startsWith('left')));
  assert.ok(left.leftIndexProximal && left.leftIndexIntermediate);
});

test('名前：番号だけならフォルダ名をつける。手は番号と左右を外す', () => {
  assert.strictEqual(PI.nameOf('C:\\a\\_My Poses\\Pose 3.vpd', 'body'), 'My Poses Pose 3');
  assert.strictEqual(PI.nameOf('C:\\a\\Seated\\2.vpd', 'body'), 'Seated 2');
  assert.strictEqual(PI.nameOf('C:\\a\\b\\手を振る.vpd', 'body'), '手を振る');
  assert.strictEqual(PI.nameOf('C:\\a\\h\\013_ピース_右手.vpd', 'hand'), 'ピース');
});

// テスト用の小さな VRMA（hips → spine → leftUpperArm。腕を 0 秒で 0°、1 秒で z +40° 回す）
function makeVrma() {
  const times = [0, 1];
  const s = Math.sin((40 * Math.PI) / 180 / 2), c = Math.cos((40 * Math.PI) / 180 / 2);
  const rots = [0, 0, 0, 1, 0, 0, s, c];
  const bin = new Float32Array([...times, ...rots]);
  const json = {
    asset: { version: '2.0' },
    nodes: [{ name: 'hips', children: [1] }, { name: 'spine', children: [2] }, { name: 'arm', rotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)] }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 32 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR' }, { bufferView: 1, componentType: 5126, count: 2, type: 'VEC4' }],
    animations: [{ channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }], samplers: [{ input: 0, output: 1, interpolation: 'LINEAR' }] }],
    extensions: { VRMC_vrm_animation: { humanoid: { humanBones: { hips: { node: 0 }, spine: { node: 1 }, leftUpperArm: { node: 2 } } } } },
  };
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const b = Buffer.from(bin.buffer);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + b.length, 8);
  const ch = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.writeUInt32LE(type, 4); return h; };
  const all = Buffer.concat([head, ch(js.length, 0x4e4f534a), js, ch(b.length, 0x004e4942), b]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}

test('VRMA を読む：休みの回転を引いて、動いたぶんだけをポーズにする', () => {
  const a = PI.parseVrma(makeVrma());
  assert.strictEqual(a.duration, 1);
  assert.deepStrictEqual(a.bones, ['hips', 'spine', 'leftUpperArm']);
  // 休みの回転（z 45°）から、動き（0° → 40°）にしたぶん：0 秒で −45°、1 秒で −5°
  assert.ok(near(a.sample(0).leftUpperArm, [0, 0, -45]));
  assert.ok(near(a.sample(1).leftUpperArm, [0, 0, -5]));
  assert.ok(near(a.sample(0.5).leftUpperArm, [0, 0, -25]));
  const f = PI.pickFrame(a);
  assert.strictEqual(f.time, 0, 'いちばん大きく動いている時（−45°）');
  assert.throws(() => PI.parseVrma(new ArrayBuffer(24)));
});

test('ファイルを読み込んで、自分のポーズと手の形として覚える（同じ名前は上書き）', async () => {
  const store = new Map();
  global.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  global.window = { addEventListener() {} };
  global.PoseImport = PI;
  delete require.cache[require.resolve('../src/figure-lib.js')];
  const L = require('../src/figure-lib.js');
  const files = {
    'C:\\p\\Seated\\1.vpd': vpd([['センター', [0, -4.5, 0], ID], ['左足ＩＫ', [0, 0, -4.5], ID]]),
    'C:\\p\\h\\001_ピース_右手.vpd': vpd([['右人指１', O, [0, 0, -0.1, 0.995]]]),
    'C:\\p\\h\\001_ピース_左手.vpd': vpd([['左人指１', O, [0, 0, -0.1, 0.995]]]),
    'C:\\p\\m\\wave.vrma': makeVrma(),
    'C:\\p\\bad.vpd': 'not a pose',
  };
  const read = async (path) => {
    const v = files[path];
    if (typeof v === 'string') return { kind: 'vpd', buf: new TextEncoder().encode(v).buffer };
    return { kind: 'vrma', buf: v };
  };
  const r = await L.importPoseFiles(Object.keys(files), read);
  assert.deepStrictEqual(r.poses.map((p) => p.name), ['Seated 1', 'wave']);
  assert.deepStrictEqual(r.hands.map((h) => h.name), ['ピース']);
  assert.strictEqual(r.errors.length, 1);
  assert.match(L.importSummary(r), /ポーズ 2 こ・手の形 1 こ/);
  // もう一度読んでも増えない
  await L.importPoseFiles(Object.keys(files), read);
  assert.strictEqual(L.myPoses().length, 2);
  assert.strictEqual(L.myHands().length, 1);
  // 手の形を当てる・見分ける
  const val = Figure.MY + L.myHands()[0].key;
  const hb = L.handBones(val, 'right');
  assert.strictEqual(Object.keys(hb).length, 15);
  assert.strictEqual(L.handShapeOf(hb, 'right'), val);
  assert.match(L.handOptions(), /読み込んだ手の形/);
});

test('ポーズの小さな絵：T ポーズは腕が横、立つ形は腕が下', () => {
  const T = require('../src/pose-thumb.js');
  const t = T.skeleton({}).P;
  assert.ok(t.leftMiddleDistal[0] > 0.6, '左手は +X（モデルの左）');
  assert.ok(t.rightMiddleDistal[0] < -0.6);
  assert.ok(Math.abs(t.leftToes[1]) < 0.05, 'つま先は床の近く');
  assert.ok(t.head[1] > 1.3, '頭はいちばん上');
  assert.ok(T.skeleton(Figure.boneRotations(Figure.POSE.stand)).P.leftHand[1] < 0.95, '立つ形では手が腰より下');
});

test('絵で選ぶ一覧：組み込み・自分のポーズを並べ、名前を変え・まとめて消せる', () => {
  const store = new Map();
  global.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  global.window = { addEventListener() {} };
  delete require.cache[require.resolve('../src/figure-lib.js')];
  const L = require('../src/figure-lib.js');
  const a = L.saveMyPose('あ', { leftUpperArm: [0, 0, -40] });
  const b = L.saveMyPose('い', { rightUpperArm: [0, 0, 40] });
  L.saveMyPose('う', {});
  const e = L.poseEntries();
  assert.strictEqual(e.filter((x) => x.group === 'builtin').length, Figure.POSES.length);
  assert.ok(e.filter((x) => x.group === 'builtin').every((x) => Figure.KINDS.some((k) => k.id === x.kind)));
  assert.ok(e.find((x) => x.value === 'chair').props.some((p) => p.kind === 'chair'));
  assert.deepStrictEqual(e.filter((x) => x.group === 'my').map((x) => x.name), ['あ', 'い', 'う']);
  assert.ok(e.find((x) => x.value === Figure.MY + a.key).bones.leftUpperArm);
  assert.ok(L.renameMyPose(a.key, '  手を  下げる '));
  assert.strictEqual(L.findMyPose(Figure.MY + a.key).name, '手を 下げる');
  assert.strictEqual(L.renameMyPose(a.key, ''), false, '空の名前にはしない');
  assert.strictEqual(L.removeMyPoses([a.key, b.key, 'none']), 2);
  assert.deepStrictEqual(L.myPoses().map((p) => p.name), ['う']);
});
