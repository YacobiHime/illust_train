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
