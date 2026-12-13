// お手本の図のテスト（壊れた数値が無い・見るところがある・演習の id と合っている）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Examples = require('../src/examples.js');

// curriculum.js はブラウザ用のファイルなので、中の演習の id だけ読む
const cur = fs.readFileSync(path.join(__dirname, '../src/curriculum.js'), 'utf8');
const exIds = [...cur.matchAll(/\{ id: '([a-z0-9-]+)', name:/g)].map((m) => m[1]);

test('どの図も SVG として書けて、壊れた数値が無い', () => {
  for (const id of Examples.ids()) {
    const s = Examples.svg(id);
    assert.ok(s.startsWith('<svg') && s.endsWith('</svg>'), id);
    assert.ok(!/NaN|undefined|Infinity/.test(s), `${id} に壊れた数値`);
    assert.strictEqual(Examples.svg(id), s, `${id} は毎回同じ絵になる`);
    assert.ok(Examples.notes(id).length >= 2, `${id} の見るところ`);
  }
  assert.strictEqual(Examples.svg('nope'), '');
});

test('図の id は、レッスンの演習か自由描きのもの', () => {
  for (const id of Examples.ids()) assert.ok(exIds.includes(id) || id.startsWith('free:'), id);
  // レッスン1の演習には全部図がある
  for (const id of exIds.filter((x) => x.startsWith('l1-') && x !== 'l1-read')) assert.ok(Examples.has(id), id);
  assert.strictEqual(Examples.forFree('頭部の立体'), 'free:head');
  assert.strictEqual(Examples.forFree('分析模写'), null);
});

test('四角形に内接する楕円の計算（正方形なら円）', () => {
  const H = Examples.homography([[0, 0], [100, 0], [100, 100], [0, 100]]);
  assert.deepStrictEqual(H([0.5, 0.5]).map(Math.round), [50, 50]);
  assert.deepStrictEqual(H([1, 1]).map(Math.round), [100, 100]);
  const q = [[10, 10], [200, 30], [180, 160], [20, 140]];
  const G = Examples.homography(q);
  for (let i = 0; i < 4; i++) {
    const c = [[0, 0], [1, 0], [1, 1], [0, 1]][i];
    const p = G(c);
    assert.ok(Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) < 1e-6);
  }
  assert.strictEqual(Examples.intersect([0, 0], [1, 0], [0, 1], [1, 1]), null);
});
