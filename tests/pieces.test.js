const test = require('node:test');
const assert = require('node:assert');
const Pieces = require('../src/pieces.js');

test('テンプレートの名前は、ファイル名から付ける', () => {
  assert.strictEqual(Pieces.templateName('C:\\x\\イベントCGテンプレート.psd'), 'イベントCG');
  assert.strictEqual(Pieces.templateName('D:/t/4コマ漫画_テンプレート.PSD'), '4コマ漫画');
  assert.strictEqual(Pieces.templateName('card template.sai2'), 'card');
  assert.strictEqual(Pieces.templateName('テンプレート.psd'), 'テンプレート');
  assert.strictEqual(Pieces.templateName(`${'あ'.repeat(80)}.psd`).length, Pieces.NAME_MAX);
});

test('テンプレートを足す：同じファイルと使えない形式は足さない。id は重ならない', () => {
  const r = Pieces.addTemplates([], ['C:\\t\\a.psd', 'c:/T/A.PSD', 'C:\\t\\b.sai2', 'C:\\t\\c.png', 'C:\\t\\noext'], 1000);
  assert.deepStrictEqual(r.list.map((t) => t.name), ['a', 'b']);
  assert.deepStrictEqual([r.added, r.skipped], [2, 3]);
  assert.strictEqual(new Set(r.list.map((t) => t.id)).size, 2);
  assert.strictEqual(Pieces.addTemplates(r.list, ['C:\\t\\a.psd'], 1000).added, 0);
  assert.strictEqual(r.list.length, 2, '元の一覧は書きかえない');
});

test('保存された記録を整える（壊れた項目は外す・日付と数を確かめる）', () => {
  assert.deepStrictEqual(Pieces.cleanTemplates(null), []);
  assert.deepStrictEqual(Pieces.cleanTemplates([{ id: 'a', path: 'C:\\絵テンプレート.psd' }, { id: 'a', path: 'x.psd' }, { id: 'b' }, null]),
    [{ id: 'a', name: '絵', path: 'C:\\絵テンプレート.psd' }]);
  assert.deepStrictEqual(Pieces.cleanPieces('x'), []);
  const [p] = Pieces.cleanPieces([{ id: 'p', name: ' 夏の  一枚 ', path: 'C:\\a.psd', started: '2026-12-23', done: 'きのう', born: 'x' }, { id: 'q', path: '' }]);
  assert.deepStrictEqual(p, { id: 'p', name: '夏の 一枚', path: 'C:\\a.psd', template: '', template_name: '', started: '2026-12-23', opened: '2026-12-23', done: '', born: 0, hidden: false });
  // 整えたものをもう一度整えても変わらない
  assert.deepStrictEqual(Pieces.cleanPieces([p]), [p]);
});

test('描きかけは最後に開いた順、完成は新しい順。外したものは出さない', () => {
  const list = [
    { id: 'a', opened: '2026-12-20', done: '' },
    { id: 'b', opened: '2026-12-23', done: '' },
    { id: 'c', opened: '2026-12-23', done: '' },
    { id: 'd', opened: '2026-12-24', done: '2026-12-24' },
    { id: 'e', opened: '2026-12-24', done: '2026-12-25' },
    { id: 'f', opened: '2026-12-26', done: '', hidden: true },
  ];
  const ids = (x) => x.map((p) => p.id);
  assert.deepStrictEqual(ids(Pieces.active(list)), ['c', 'b', 'a']);
  assert.deepStrictEqual(ids(Pieces.finished(list)), ['e', 'd']);
  assert.deepStrictEqual(ids(Pieces.hidden(list)), ['f']);
  assert.strictEqual(list[0].id, 'a', '元の一覧は書きかえない');
});

test('作品の今のようす', () => {
  const p = { born: 500 };
  assert.strictEqual(Pieces.stateOf(p, null), 'unknown');
  assert.strictEqual(Pieces.stateOf(p, { exists: false, mtime: 0 }), 'missing');
  assert.strictEqual(Pieces.stateOf(p, { exists: true, mtime: 500 }), 'untouched');
  assert.strictEqual(Pieces.stateOf(p, { exists: true, mtime: 900 }), 'saved');
  assert.strictEqual(Pieces.stateOf({ born: 0 }, { exists: true, mtime: 0 }), 'saved');
});

test('はじめから入っているテンプレートは、画面・見本の絵・PSD を作る側でそろっている', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const rust = fs.readFileSync(path.join(root, 'src-tauri/src/pieces.rs'), 'utf8');
  const table = rust.slice(rust.indexOf('const BUILTINS'), rust.indexOf('];', rust.indexOf('const BUILTINS')));
  const ids = [...table.matchAll(/^\s*\("(\w+)"/gm)].map((m) => `builtin:${m[1]}`);
  assert.deepStrictEqual(Pieces.BUILTIN.map((t) => t.id), ids);
  assert.ok(ids.length >= 5);
  for (const t of Pieces.BUILTIN) {
    assert.ok(t.name && t.note, t.id);
    assert.strictEqual(Pieces.cleanName(t.name), t.name);
    assert.ok(fs.existsSync(path.join(root, 'src', t.thumb)), t.thumb);
  }
  // 記録に入れても、そのまま残る
  const [p] = Pieces.cleanPieces([{ id: 'p1', name: 'a', path: 'C:/a.psd', template: 'builtin:koma', template_name: '漫画原稿（5コマ）' }]);
  assert.strictEqual(p.template, 'builtin:koma');
});
