'use strict';
// 作品フォルダの引っ越し：中身を写し終えたあとに、記録の中の場所を新しいフォルダに書き換える。
// 写すのは relocate.rs。画面は relocateview.js。画面を使わない計算だけなので、テストでも使う。

const Relocate = (() => {
  const St = typeof Study !== 'undefined' ? Study : require('./study.js');

  /** 新しい場所の中の位置をつなぐ（区切りは、新しい場所の書き方に合わせる） */
  function join(dir, rest) {
    const sep = dir.includes('/') && !dir.includes('\\') ? '/' : '\\';
    return dir.replace(/[\\/]+$/, '') + sep + rest.replace(/[\\/]/g, sep);
  }
  /** dir から見た位置。dir の中に無ければ null */
  const inside = (path, dir) => (St.inDir(path, dir) ? path.slice(String(dir).replace(/[\\/]+$/, '').length + 1) : null);

  /**
   * path の引っ越し先。写していなければ null。
   * move … { from: [{ dir, template }], to }（relocate.rs の結果）。
   * template があるフォルダからは、ひな形と、そのとなりの日付のキャンバス（oekaki_…）だけを写している
   */
  function target(path, move) {
    // リンクのフォルダの中身は写していない
    if (typeof path === 'string' && (move.links || []).some((l) => inside(path, l) !== null || St.sameDir(l, path))) return null;
    for (const f of move.from) {
      const rest = typeof path === 'string' ? inside(path, f.dir) : null;
      if (rest === null) continue;
      if (f.template && (/[\\/]/.test(rest) || (rest !== f.template && !rest.startsWith('oekaki_')))) continue;
      return join(move.to, rest);
    }
    return null;
  }

  /** 記録の中の場所を書き換えた、新しい記録を返す（元の S は変えない） */
  function apply(S, move) {
    const out = JSON.parse(JSON.stringify(S));
    const file = (p) => target(p, move) || p;
    const dir = (p) => (move.from.some((f) => !f.template && St.sameDir(f.dir, p)) ? move.to : file(p));
    const keys = (o, f) => {
      const next = {};
      for (const [k, v] of Object.entries(o || {})) {
        const to = f(k);
        // 書き換えた先にもう記録があれば、動いてきたほう（もとから付けていた種類・メモ）を残す
        if (to !== k || !(k in next)) next[to] = v;
      }
      return next;
    };

    // 作品の種類とメモは、見ているフォルダからの位置で覚えている
    const watch = S.settings.watch_dir;
    if (watch) {
      out.artworks = keys(out.artworks, (rel) => {
        const rest = inside(file(join(watch, rel)), move.to);
        return rest === null ? rel : rest.replace(/\\/g, '/');
      });
    }
    const s = out.settings;
    s.watch_dir = move.to;
    s.canvas_dir = move.to;
    s.canvas_template = s.canvas_template && file(s.canvas_template);
    for (const t of out.piece_templates || []) t.path = file(t.path);
    for (const p of out.pieces || []) {
      p.path = file(p.path);
      p.template = file(p.template);
    }
    out.ink_checks = keys(out.ink_checks, file);
    // 模写の絵を、作品と同じフォルダに置いていたとき
    s.copy_dirs = (s.copy_dirs || []).map(dir);
    s.copy_sel = (s.copy_sel || []).map(dir);
    out.studies = keys(out.studies, file);
    for (const m of out.mistakes || []) m.study = file(m.study);
    for (const d of Object.values(out.days || {})) {
      if (d.copy_offer) d.copy_offer = d.copy_offer.map(file);
      if (d.copy_pick) d.copy_pick = file(d.copy_pick);
    }
    return out;
  }

  /** 大きさ（バイト）を読みやすく */
  function sizeText(bytes) {
    if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)}KB`;
    const mb = bytes / 1024 / 1024;
    return mb < 1000 ? `${mb < 10 ? mb.toFixed(1) : Math.round(mb)}MB` : `${(mb / 1024).toFixed(1)}GB`;
  }

  return { target, apply, sizeText };
})();

if (typeof module !== 'undefined') module.exports = Relocate;
