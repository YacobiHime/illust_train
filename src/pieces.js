'use strict';
// 作品：テンプレート（か白紙）から始めて、何日もかけて仕上げる絵。
// メイン窓とテスト（node）で同じものを使う。画面は piecesview.js、ファイルを作る・開くのは pieces.rs。
//
// 記録（state.json）
//   piece_templates … [{ id, name, path }]（PC にあるファイルを登録したもの。中身はアプリに入れない）
//   pieces … [{ id, name, path, template, template_name, started, opened, done, born, hidden }]
//     template … もとにしたファイル。はじめから入っているものは「builtin:koma」の形（BUILTIN）
//     path … 作品のファイル、born … 作ったときの更新日時（まだ保存していないことを見分ける）
//     started・opened・done … 'YYYY-MM-DD'（done は完成にした日。まだなら空）、hidden … 一覧から外した（ファイルは残る）

const Pieces = (() => {
  const NAME_MAX = 40;
  /** 登録できるテンプレートの形式 */
  const EXTS = ['psd', 'sai2', 'sai'];

  /**
   * はじめから入っているテンプレート（絵は tools/templates.js で作る。PSD にするのは pieces.rs の BUILTINS）
   * id … 記録に入れる印、thumb … 選ぶときの見本、note … 選んだときに出す説明
   */
  const BUILTIN = [
    ['ekonte', '絵コンテ', 'A4 縦に5カット（画面は 16:9）。カット番号・内容とカメラ・セリフと音・秒数を書く欄つき。動画や、場面のつながりを考えるときに'],
    ['name', '漫画のネーム', 'A4 横に見開き4つ（8ページ分）。ペンを入れる前に、コマ割りとセリフの流れだけを小さく描いて確かめる'],
    ['manga', '漫画原稿（1ページ）', 'B5 仕上がり。コマ割りは自由。塗り足し・仕上がり線・内枠の目安つき'],
    ['koma', '漫画原稿（5コマ）', 'B5 仕上がり。コマ割り済みで、コマからはみ出した線は自動で隠れる。コマ割りに迷わず描き始めたいときに'],
    ['spread', '漫画原稿（見開き）', 'B5 の2ページ分。右のページから読む。大きいので、重いときは1ページのほうを'],
  ].map(([id, name, note]) => ({ id: `builtin:${id}`, name, note, thumb: `templates/${id}.png` }));

  const text = (v, max = 1000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const cleanName = (v) => text(v, 1000).replace(/\s+/g, ' ').slice(0, NAME_MAX).trim();
  const baseName = (p) => String(p || '').split(/[\\/]/).pop();
  const samePath = (a, b) => String(a).replace(/\//g, '\\').toLowerCase() === String(b).replace(/\//g, '\\').toLowerCase();

  /** ファイル名からテンプレートの名前：「イベントCGテンプレート.psd」→「イベントCG」 */
  function templateName(path) {
    const stem = baseName(path).replace(/\.[^.]+$/, '');
    return cleanName(stem.replace(/[\s_＿・-]*(テンプレート|テンプレ|ひな形|template)$/i, '')) || cleanName(stem) || 'テンプレート';
  }

  /** ほかと重ならない id */
  function newId(list, head, now = Date.now()) {
    const used = new Set(list.map((x) => x.id));
    const base = `${head}${now.toString(36)}`;
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
    return id;
  }

  /** 保存された記録を整える（壊れた項目は外す） */
  function cleanTemplates(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).filter((t) => t && typeof t.id === 'string' && t.id && text(t.path) && !seen.has(t.id) && seen.add(t.id))
      .map((t) => ({ id: t.id, name: cleanName(t.name) || templateName(t.path), path: text(t.path) }));
  }
  function cleanPieces(list) {
    const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
    const seen = new Set();
    return (Array.isArray(list) ? list : []).filter((p) => p && typeof p.id === 'string' && p.id && text(p.path) && !seen.has(p.id) && seen.add(p.id))
      .map((p) => ({
        id: p.id, name: cleanName(p.name) || '無題', path: text(p.path), template: text(p.template), template_name: cleanName(p.template_name),
        started: day(p.started), opened: day(p.opened) || day(p.started), done: day(p.done), born: Number.isSafeInteger(p.born) ? p.born : 0,
        hidden: !!p.hidden,
      }));
  }

  /** 選んだファイルをテンプレートに足す。もう登録してあるもの・使えない形式は足さない → { list, added, skipped } */
  function addTemplates(list, paths, now) {
    const out = [...list];
    let added = 0;
    let skipped = 0;
    for (const path of paths || []) {
      const ext = (/\.([^.\\/]+)$/.exec(path) || [])[1] || '';
      if (!EXTS.includes(ext.toLowerCase()) || out.some((t) => samePath(t.path, path))) { skipped++; continue; }
      out.push({ id: newId(out, 't', now), name: templateName(path), path });
      added++;
    }
    return { list: out, added, skipped };
  }

  /** 描きかけ（最後に開いたものが先。同じ日なら後から始めたもの） */
  const active = (list) => list.map((p, i) => [p, i]).filter(([p]) => !p.done && !p.hidden)
    .sort(([a, i], [b, j]) => (a.opened < b.opened ? 1 : a.opened > b.opened ? -1 : j - i)).map(([p]) => p);
  /** 完成したもの（新しい順） */
  const finished = (list) => list.map((p, i) => [p, i]).filter(([p]) => p.done && !p.hidden)
    .sort(([a, i], [b, j]) => (a.done < b.done ? 1 : a.done > b.done ? -1 : j - i)).map(([p]) => p);

  /** 一覧から外したもの */
  const hidden = (list) => list.filter((p) => p.hidden);

  /** 作品の今のようす。card … ファイルを調べた結果（まだなら null）→ 'unknown' / 'missing' / 'untouched' / 'saved' */
  function stateOf(piece, card) {
    if (!card) return 'unknown';
    if (!card.exists) return 'missing';
    return piece.born && card.mtime === piece.born ? 'untouched' : 'saved';
  }

  return { NAME_MAX, EXTS, BUILTIN, cleanName, baseName, samePath, templateName, newId, cleanTemplates, cleanPieces, addTemplates, active, finished, hidden, stateOf };
})();

if (typeof module !== 'undefined') module.exports = Pieces;
