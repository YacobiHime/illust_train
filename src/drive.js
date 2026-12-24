'use strict';
// スマホ版：Google ドライブから読んだ一覧の扱い（画面を使わない）。作品の並べ方・模写する絵の引き方・スマホに置いておく絵の選び方。
// ドライブとのやり取りは android/ の Drive.kt、画面は phone.js。
//
// 一覧（files）… フォルダの中の全部 [{ id, rel（フォルダからの位置。区切りは /）, time（更新日時 ms）, size }]
// 記録（S）に足すもの
//   S.drive.roots … 使うフォルダ [{ id, name, owner, use: 'works' | 'copy' }]
//   S.drive.off   … くじに入れない絵師ごとのフォルダ（"フォルダの id/名前"）
//   S.mine        … スマホのファイル選びで足した模写の絵 { id: { name, at（足した時刻） } }
//   S.studies     … 模写した絵 { id: { name, copies, last } }
//   days[日].copy_offer・copy_rerolls・copy_pick … 今日の候補・引き直した回数・選んだ絵（どれも絵の id）

const Drive = (() => {
  const St = typeof Study !== 'undefined' ? Study : require('./study.js');
  const pad = (n) => String(n).padStart(2, '0');
  const nameOf = (rel) => String(rel || '').split('/').pop();
  const ext = (rel) => (/\.([a-z0-9]+)$/i.exec(rel) || ['', ''])[1].toLowerCase();
  /** PC 版（artworks.rs）と同じ形式 */
  const IMAGES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
  const isImage = (f) => IMAGES.includes(ext(f.rel));

  /** ファイル名の日付（PC 版の date_from_name と同じ決まり）。無ければ '' */
  function dateFromName(name) {
    for (const m of String(name || '').matchAll(/(?<!\d)(?=(2\d{3})(?:([-_.])(\d{2})[-_.](\d{2})|(\d{2})(\d{2}))(?!\d))/g)) {
      const [y, mo, d] = [m[1], m[3] || m[5], m[4] || m[6]].map(Number);
      const t = new Date(Date.UTC(y, mo - 1, d));
      if (y <= 2100 && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d) return `${y}-${pad(mo)}-${pad(d)}`;
    }
    return '';
  }
  const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

  /** 作品の画面に出すもの（新しい順）。画像と PSD。.sai2 は見本が無いので、PC 版と同じく出さない */
  function works(files) {
    return (files || []).filter((f) => isImage(f) || ext(f.rel) === 'psd').map((f) => {
      const name = nameOf(f.rel);
      return { id: f.id, name, time: f.time, date: dateFromName(name) || dayOf(f.time), kind: St.kindFromName(name), paper: St.paperOf(name) };
    }).sort((a, b) => (a.date === b.date ? b.time - a.time || (a.name < b.name ? -1 : 1) : a.date < b.date ? 1 : -1));
  }
  /** 日付ごとにまとめる → [{ date, items }] */
  function byDate(items) {
    const out = [];
    for (const it of items) {
      if (!out.length || out[out.length - 1].date !== it.date) out.push({ date: it.date, items: [] });
      out[out.length - 1].items.push(it);
    }
    return out;
  }

  const roots = (S, use) => S.drive.roots.filter((r) => r.use === use);
  /** 模写フォルダの中の、絵師ごとのフォルダ → [{ key, name, count, on }] */
  function groups(S, root, files) {
    return St.groups((files || []).filter(isImage)).map((g) => {
      const key = `${root.id}/${g.name}`;
      return { key, ...g, on: !S.drive.off.includes(key) };
    });
  }
  /**
   * くじに入れる絵（study.js の makeOffer に渡す形）。lists … { フォルダの id: 一覧 }。
   * 絵師ごとになるべく違うところから出すよう、rel の最初を「フォルダ / 絵師」にする
   */
  function copyItems(S, lists) {
    const seen = new Set();
    const out = [];
    for (const r of roots(S, 'copy')) {
      for (const f of lists[r.id] || []) {
        const g = St.groupOf(f.rel);
        if (!isImage(f) || seen.has(f.id) || (g && S.drive.off.includes(`${r.id}/${g}`))) continue;
        seen.add(f.id);
        const folder = `${r.name}${g ? ` - ${g}` : ''}`.replace(/\//g, '／');
        out.push({ path: f.id, rel: `${folder}/${nameOf(f.rel)}`, folder, name: nameOf(f.rel) });
      }
    }
    return out;
  }

  /** ファイル選びで足した絵（くじに入れる形。新しく足した順）。いつもスマホの中にある */
  const MINE = '足した絵';
  const mineItems = (S) => Object.entries(S.mine).sort((a, b) => b[1].at - a[1].at)
    .map(([id, x]) => ({ path: id, rel: `${MINE}/${nameOf(x.name)}`, folder: MINE, name: nameOf(x.name) }));
  /** 記録とスマホの中の絵（ids）を合わせる。絵が無いものは記録から外し、記録に無い絵は足す */
  function syncMine(S, ids, now) {
    for (const id of Object.keys(S.mine)) if (!ids.includes(id)) delete S.mine[id];
    for (const id of ids) if (!S.mine[id]) S.mine[id] = { name: '名前の無い絵', at: now };
  }

  /** 電波が無いとき用に、スマホに置いておく枚数（1枚およそ 0.3MB） */
  const KEEP = 100;
  /**
   * スマホに置いておく絵の入れ替え。kept … 今ある絵の id。
   * 今日の候補は必ず残す。足りない分は、まだ模写していない絵から、絵師が偏らないように足す。
   * 一覧に無くなった絵・くじから外したフォルダの絵・模写し終えた絵（あふれた分）は消す → { get, drop }
   */
  function keepPlan(items, S, today, kept, { limit = KEEP, rnd = Math.random } = {}) {
    const d = S.days[today] || {};
    const must = new Set([...(d.copy_offer || []), d.copy_pick].filter(Boolean));
    const ok = new Set(items.map((i) => i.path));
    const done = (id) => St.copied(S.studies, id);
    const stay = kept.filter((id) => must.has(id) || ok.has(id))
      .sort((a, b) => must.has(b) - must.has(a) || done(a) - done(b));
    const keep = stay.filter((id, i) => must.has(id) || i < limit);
    // 模写していない絵が足りないときは、模写した絵を置きかえる
    const have = new Set(keep);
    const rest = items.filter((i) => !have.has(i.path));
    const fresh = rest.filter((i) => !done(i.path));
    const old = keep.filter((id) => done(id) && !must.has(id));
    const room = limit - keep.length;
    const n = Math.max(room, Math.min(room + old.length, fresh.length));
    const get = n > 0 ? St.makeOffer(rest, S, today, { n, rnd }) : [];
    const swap = new Set(old.slice(0, Math.max(0, get.length - Math.max(0, room))));
    const now = new Set(keep.filter((id) => !swap.has(id)));
    return { get, drop: kept.filter((id) => !now.has(id)) };
  }

  /** 模写した絵として数える（同じ日に何度呼んでも1回） */
  function markCopied(S, id, name, today) {
    const st = S.studies[id] || (S.studies[id] = { name, copies: 0, last: '' });
    if (st.last === today) return false;
    st.copies += 1;
    st.last = today;
    return true;
  }

  return { KEEP, isImage, dateFromName, works, byDate, roots, groups, copyItems, mineItems, syncMine, keepPlan, markCopied };
})();

if (typeof module !== 'undefined') module.exports = Drive;
