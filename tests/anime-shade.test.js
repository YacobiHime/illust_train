'use strict';
// アニメ調の描き方は、MToon（three-vrm）のシェーダーの決まった場所を差しかえて作る。
// three-vrm を入れ替えたときに、差しかえる場所が無くなっていないかを確かめる（色の見た目は画面で確かめる）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = path.join(__dirname, '..', 'src');
const vrm = fs.readFileSync(path.join(src, 'vendor/three/three-vrm.module.min.js'), 'utf8').replace(/\r\n/g, '\n');
/** 文字列（`…`）の中のシェーダーを取り出す */
function shaderWith(mark) {
  const i = vrm.indexOf(mark);
  assert.ok(i > 0, mark);
  let a = i, b = i;
  while (vrm[a] !== '`' || vrm[a - 1] === '\\') a--;
  while (vrm[b] !== '`' || vrm[b - 1] === '\\') b++;
  return vrm.slice(a + 1, b).replace(/\\`/g, '`');
}
const braces = (s) => { const c = s.replace(/\/\/[^\n]*/g, ''); return c.split('{').length - c.split('}').length; };
const ends = (s) => (s.match(/^\s*#if/gm) || []).length - (s.match(/^\s*#endif/gm) || []).length;

// anime-shade.js は画面用の ES モジュールなので、差しかえの関数だけを取り出して動かす
const text = fs.readFileSync(path.join(src, 'anime-shade.js'), 'utf8').replace(/\r\n/g, '\n');
const part = text.slice(text.indexOf('const PARS ='), text.indexOf('/**\n * 1つの表示')).replace(/export function/g, 'function');
const { patchFragment, patchVertex } = new Function(`${part}\nreturn { patchFragment, patchVertex };`)();

test('色の計算・奥行き・輪郭線を、MToon のシェーダーに組み込める', () => {
  const before = shaderWith('uniform vec3 litFactor;');
  const after = patchFragment(before);
  for (const w of ['aShadeOf( B, skin )', 'if ( aPre > 0.5 )', 'uniform sampler2D aDepth', 'float projectionScale()']) assert.ok(after.includes(w), w);
  assert.ok(!after.includes('col = outlineColorFactor'), '元の輪郭線の色は使わない');
  assert.strictEqual(braces(after), braces(before), 'かっこの数');
  assert.strictEqual(ends(after), 0, '#if と #endif の数');
  assert.ok(after.indexOf('uniform sampler2D aDepth') < after.indexOf('void main() {'));
});

test('輪郭線の太さを差しかえられる', () => {
  const before = shaderWith('#ifdef OUTLINE_WIDTH_SCREEN');
  const after = patchVertex(before);
  assert.ok(after.includes('aLineW') && !after.includes('OUTLINE_WIDTH_SCREEN'));
  assert.strictEqual(ends(after), 0);
});

test('形の違うシェーダーなら、だまって崩れずエラーにする', () => {
  assert.throws(() => patchFragment('void main() {}'), /組み込めませんでした/);
  assert.throws(() => patchVertex('void main() {}'), /組み込めませんでした/);
});

test('影を受ける・色を決める文字の中に、シェーダーの予約語を変数に使っていない', () => {
  for (const w of ['cast', 'sample', 'filter', 'input', 'output', 'half', 'fixed', 'common', 'active']) {
    assert.ok(!new RegExp(`\\b(float|vec[234]|bool|int)\\s+${w}\\b`).test(part), w);
  }
});
