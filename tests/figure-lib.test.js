const test = require('node:test');
const assert = require('node:assert');

// localStorage と window の代わり
function setup(initial = {}) {
  const store = new Map(Object.entries(initial));
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  global.window = { addEventListener() {} };
  global.Figure = require('../src/figure.js');
  delete require.cache[require.resolve('../src/figure-lib.js')];
  return { L: require('../src/figure-lib.js'), store };
}

test('前の場所（お手本窓の設定）にあった一覧を移す', () => {
  const old = { figure: { models: [{ key: 'a', name: 'A', path: 'C:\\m\\a.pmx', kind: 'pmx' }, { key: 'bad', path: 'x', kind: 'zip' }], vpds: [{ key: 'v', name: 'V', path: 'C:\\p.vpd' }] } };
  const { L, store } = setup({ 'oekaki-ref-prefs': JSON.stringify(old) });
  assert.deepStrictEqual(L.models().map((m) => m.key), ['a']);
  assert.deepStrictEqual(L.vpds().map((v) => v.key), ['v']);
  assert.ok(store.has('oekaki-3d-library'));
  assert.ok(L.findVpd('vpd:v'));
  assert.strictEqual(L.findVpd('stand'), null);
});

test('ファイルを足す・名前をそろえる・外す（同じファイルは1つだけ）', () => {
  const { L } = setup();
  const m = L.addModelPath('D:\\models\\ミク.pmx');
  assert.strictEqual(m.kind, 'pmx');
  assert.strictEqual(m.name, 'ミク');
  assert.strictEqual(L.addModelPath('D:\\models\\ミク.pmx').key, m.key);
  assert.throws(() => L.addModelPath('D:\\models\\a.zip'));
  L.nameFromInfo(m.key, { modelName: '初音ミク' });
  assert.strictEqual(L.findModel(m.key).name, '初音ミク');
  assert.deepStrictEqual(L.specOf(m.key), { key: m.key, path: 'D:\\models\\ミク.pmx' });
  assert.strictEqual(L.specOf('uniform'), 'uniform');
  assert.strictEqual(L.specOf('gone'), 'study');
  L.removeModel(m.key);
  assert.strictEqual(L.models().length, 0);
  assert.ok(!L.hasModel(m.key) && L.hasModel('study'));
});

test('一覧の HTML は名前をエスケープする', () => {
  const { L } = setup();
  L.addModelPath('C:\\x\\<b>.vrm');
  assert.ok(L.modelOptions().includes('&lt;b&gt;'));
  assert.ok(!L.modelOptions().includes('<b>'));
  assert.ok(L.termsHtml({ modelName: 'a', comment: '<script>' }).includes('&lt;script&gt;'));
  assert.ok(L.termsHtml(null).includes('情報はありません'));
});

test('見方の設定は保存して読み直せる', () => {
  const { L } = setup();
  assert.strictEqual(L.settings().controls, 'standard');
  L.saveSettings({ controls: 'mmd', quality: 'rt' });
  assert.deepStrictEqual(L.settings(), { controls: 'mmd', quality: 'rt', lightHeight: 45, outline: true });
  L.saveSettings({ controls: 'nope' });
  assert.strictEqual(L.settings().controls, 'standard');
});

test('自分のポーズ：保存・上書き・一覧・消す', () => {
  const { L } = setup();
  assert.deepStrictEqual(L.myPoses(), []);
  const p = L.saveMyPose('手を振る', { rightUpperArm: [0, 0, -30], foo: [1, 1, 1] });
  assert.deepStrictEqual(p.bones, { rightUpperArm: [0, 0, -30] });
  assert.strictEqual(L.findMyPose('my:' + p.key).name, '手を振る');
  assert.strictEqual(L.findMyPose(p.key), null);
  assert.match(L.poseOptions(), /自分のポーズ/);
  assert.strictEqual(L.poseLabel('my:' + p.key), '手を振る');
  assert.strictEqual(L.poseLabel('x', { pose: 'edit', vpdActive: false }), '作っているポーズ');
  const q = L.saveMyPose('手を大きく振る', { rightUpperArm: [0, 0, -60] }, p.key);
  assert.strictEqual(q.key, p.key);
  assert.strictEqual(L.myPoses().length, 1);
  assert.deepStrictEqual(L.myPoses()[0].bones, { rightUpperArm: [0, 0, -60] });
  assert.throws(() => L.saveMyPose('  ', {}));
  L.saveMyPose('もう1つ', {});
  assert.strictEqual(L.myPoses().length, 2);
  L.removeMyPose(p.key);
  assert.deepStrictEqual(L.myPoses().map((x) => x.name), ['もう1つ']);
  assert.doesNotMatch(L.poseOptions(), /手を大きく振る/);
});

test('自分のポーズ：椅子などの小物も一緒に覚え、小物なしで上書きすると消える', () => {
  const { L } = setup();
  const { bones, props } = Figure.poseShape(Figure.POSE.tea);
  const p = L.saveMyPose('お茶', bones, null, props);
  assert.deepStrictEqual(L.findMyPose(Figure.MY + p.key).props.map((x) => x.kind), props.map((x) => x.kind));
  L.saveMyPose('お茶', bones, p.key, []);
  assert.strictEqual(L.findMyPose(Figure.MY + p.key).props, undefined);
});

test('自分のポーズ：壊れた保存データは外す', () => {
  const lib = { models: [], vpds: [], poses: [{ key: 'ok1', name: 'A', bones: {} }, { key: 'ok1', name: 'dup' }, { key: 'BAD!', name: 'x' }, null, { key: 'ok2', name: '' }] };
  const { L } = setup({ 'oekaki-3d-library': JSON.stringify(lib) });
  assert.deepStrictEqual(L.myPoses().map((p) => p.name), ['A']);
  // モデルを足しても自分のポーズは消えない
  L.addModelPath('D:\\m\\a.vrm');
  assert.strictEqual(L.myPoses().length, 1);
});
