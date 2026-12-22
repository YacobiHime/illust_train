'use strict';
// ポーズを絵で見て選ぶ画面（メイン窓の「3Dモデル」タブと、お手本窓で使う）。
//   ・小さな人形の絵と名前で並べる。名前で探す・種類でしぼる・名前順に並べる
//   ・「整理する」で、自分のポーズの名前を変えたり、いくつか選んでまとめて消したりできる
// figure.js・pose-import.js・pose-thumb.js・figure-lib.js の後に読み込む。

const PoseGallery = (() => {
  const L = FigureLib;
  const esc = L.esc;
  // 種類（組み込みのポーズは立つ・しぐさ…の種類ごと）
  const GROUPS = { all: 'すべて', ...Object.fromEntries(Figure.KINDS.map((k) => [k.id, k.label])), my: '自分のポーズ', vpd: '前の版の VPD' };
  const groupOf = (e) => e.kind || e.group;
  const S = { el: null, opts: null, q: '', group: 'all', sort: 'saved', organize: false, picked: new Set(), armed: false };

  function build() {
    const el = document.createElement('div');
    el.className = 'pg-back';
    el.hidden = true;
    el.innerHTML = `
      <div class="pg" role="dialog" aria-label="ポーズを選ぶ">
        <div class="pg-head">
          <b class="pg-title">ポーズを選ぶ</b>
          <input class="pg-search" type="search" placeholder="名前で探す" title="名前の一部を入れると、合うものだけ出す">
          <select class="pg-sort" title="並べ方"><option value="saved">並び：いつもの順</option><option value="name">並び：名前順</option></select>
          <span class="pg-spacer"></span>
          <button class="pg-organize" title="自分のポーズの名前を変えたり、まとめて消したりする">整理する</button>
          <button class="pg-close" title="閉じる（Esc）">閉じる</button>
        </div>
        <div class="pg-groups" role="group" aria-label="種類でしぼる"></div>
        <p class="pg-help"></p>
        <div class="pg-grid"></div>
        <div class="pg-foot" hidden>
          <span class="pg-count"></span>
          <button class="pg-all">すべて選ぶ</button>
          <button class="pg-none">選ぶのをやめる</button>
          <span class="pg-spacer"></span>
          <button class="pg-del" disabled>選んだものを消す</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    const $ = (s) => el.querySelector(s);
    el.addEventListener('pointerdown', (e) => { if (e.target === el) close(); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    $('.pg-search').addEventListener('input', (e) => { S.q = e.target.value; render(); });
    $('.pg-groups').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { S.group = b.dataset.group; render(); $('.pg-grid').scrollTop = 0; } });
    $('.pg-sort').addEventListener('change', (e) => { S.sort = e.target.value; render(); });
    $('.pg-organize').addEventListener('click', () => { S.organize = !S.organize; S.picked.clear(); S.armed = false; render(); });
    $('.pg-close').addEventListener('click', close);
    $('.pg-all').addEventListener('click', () => { visible().filter((e) => e.group === 'my').forEach((e) => S.picked.add(e.key)); S.armed = false; render(); });
    $('.pg-none').addEventListener('click', () => { S.picked.clear(); S.armed = false; render(); });
    $('.pg-del').addEventListener('click', () => {
      if (!S.picked.size) return;
      if (!S.armed) { S.armed = true; renderFoot(); return; }
      const n = L.removeMyPoses([...S.picked]);
      S.picked.clear();
      S.armed = false;
      changed(`${n} こ消しました`);
    });
    $('.pg-grid').addEventListener('click', (e) => {
      const card = e.target.closest('.pg-card');
      if (!card || e.target.closest('.pg-name-in')) return;
      const entry = entries().find((x) => x.value === card.dataset.value);
      if (!entry) return;
      if (S.organize) {
        if (entry.group !== 'my') return;
        if (S.picked.has(entry.key)) S.picked.delete(entry.key); else S.picked.add(entry.key);
        S.armed = false;
        card.classList.toggle('picked', S.picked.has(entry.key));
        card.querySelector('.pg-check').checked = S.picked.has(entry.key);
        renderFoot();
        return;
      }
      const pick = S.opts && S.opts.onPick;
      close();
      if (pick) pick(entry.value);
    });
    $('.pg-grid').addEventListener('change', (e) => {
      const inp = e.target.closest('.pg-name-in');
      if (!inp) return;
      if (L.renameMyPose(inp.dataset.key, inp.value)) changed('名前を変えました');
      else inp.value = (L.myPoses().find((p) => p.key === inp.dataset.key) || {}).name || inp.value;
    });
    $('.pg-grid').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.closest('.pg-name-in')) { e.preventDefault(); e.target.blur(); return; }
      const card = e.target.closest('.pg-card');
      if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); card.click(); }
    });
    return el;
  }

  const entries = () => L.poseEntries();
  function visible() {
    const q = S.q.trim().toLowerCase();
    let list = entries().filter((e) => (S.organize ? e.group === 'my' : S.group === 'all' || groupOf(e) === S.group));
    if (q) list = list.filter((e) => e.name.toLowerCase().includes(q) || (e.kind && GROUPS[e.kind].includes(q)));
    if (S.sort === 'name') list = list.slice().sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));
    return list;
  }

  // ---------- 小さな絵 ----------
  // 見えている所から少しずつ描く（ポーズが多くても、開くのを待たせない）。描いた絵は、閉じるまで取っておく
  const drawn = new Map();
  const thumbKey = (e) => (e.group === 'builtin' ? e.value : JSON.stringify([e.value, e.bones, e.props]));
  const queue = new Map(); // カード → ポーズ
  let watcher = null, drawing = 0;
  function drawSome() {
    const until = performance.now() + 12;
    for (const [card, e] of queue) {
      queue.delete(card);
      if (!card.isConnected) continue;
      const c = document.createElement('canvas');
      c.width = 192;
      c.height = 240;
      PoseThumb.draw(c, e.bones, { props: e.props, air: e.air });
      drawn.set(thumbKey(e), c);
      card.querySelector('.pg-thumb').replaceChildren(c);
      if (performance.now() > until) break;
    }
    drawing = queue.size ? requestAnimationFrame(drawSome) : 0;
  }
  function thumbs(cards, list) {
    if (watcher) watcher.disconnect();
    queue.clear();
    const of = new Map();
    watcher = new IntersectionObserver((seen) => {
      for (const s of seen) {
        if (!s.isIntersecting) { queue.delete(s.target); continue; }
        if (!s.target.querySelector('canvas')) queue.set(s.target, of.get(s.target));
      }
      if (queue.size && !drawing) drawing = requestAnimationFrame(drawSome);
    }, { root: S.el.querySelector('.pg-grid'), rootMargin: '150px' });
    cards.forEach((card, i) => {
      const e = list[i];
      if (!e.bones) return;
      const c = drawn.get(thumbKey(e));
      if (c) { card.querySelector('.pg-thumb').replaceChildren(c); return; }
      of.set(card, e);
      watcher.observe(card);
    });
  }

  function render() {
    const el = S.el;
    const $ = (s) => el.querySelector(s);
    const all = entries();
    const groups = Object.keys(GROUPS).filter((g) => g === 'all' || all.some((e) => groupOf(e) === g));
    if (!groups.includes(S.group)) S.group = 'all';
    $('.pg-groups').innerHTML = groups.map((g) => `<button data-group="${g}" class="${g === S.group ? 'on' : ''}" aria-pressed="${g === S.group}">${GROUPS[g]}<small>${g === 'all' ? all.length : all.filter((e) => groupOf(e) === g).length}</small></button>`).join('');
    $('.pg-groups').hidden = S.organize;
    $('.pg-organize').classList.toggle('on', S.organize);
    $('.pg-organize').textContent = S.organize ? '整理を終わる' : '整理する';
    $('.pg-title').textContent = S.organize ? '自分のポーズを整理する' : 'ポーズを選ぶ';
    $('.pg-help').textContent = S.organize
      ? '名前は、その場で書きかえると変わります。絵を押すと選べるので、選んだものをまとめて消せます（消したポーズは元に戻せません）。'
      : '絵を押すと、そのポーズにします。色は 青＝モデルの左・赤＝右・緑＝体の真ん中。';
    const list = visible();
    const cur = S.opts ? S.opts.current : '';
    // 種類が混ざっているときは、種類ごとに見出しを付ける
    const heads = !S.organize && S.sort !== 'name' && new Set(list.map(groupOf)).size > 1;
    $('.pg-grid').innerHTML = list.length ? list.map((e, i) => `
      ${heads && (!i || groupOf(list[i - 1]) !== groupOf(e)) ? `<h4 class="pg-kind">${GROUPS[groupOf(e)]}</h4>` : ''}<div class="pg-card${e.value === cur ? ' current' : ''}${S.picked.has(e.key) ? ' picked' : ''}${S.organize ? ' organize' : ''}" data-value="${esc(e.value)}" title="${esc(e.tip || e.name)}" tabindex="0">
        ${S.organize ? `<input type="checkbox" class="pg-check" tabindex="-1" ${S.picked.has(e.key) ? 'checked' : ''}>` : ''}
        <div class="pg-thumb${e.bones ? '' : ' pg-novpd'}">${e.bones ? '' : 'VPD'}</div>
        ${S.organize ? `<textarea class="pg-name-in" rows="2" maxlength="40" data-key="${esc(e.key)}" title="名前を変える（Enter で決める）">${esc(e.name)}</textarea>` : `<span class="pg-name">${esc(e.name)}</span>`}
        ${e.group === 'my' && !S.organize && !heads && S.group === 'all' ? '<span class="pg-tag">自分</span>' : ''}
      </div>`).join('') : `<p class="pg-empty">${S.organize ? '自分のポーズはまだありません。' : '合うポーズがありません。'}</p>`;
    thumbs([...el.querySelectorAll('.pg-card')], list);
    renderFoot();
    const curCard = el.querySelector('.pg-card.current');
    if (curCard && !S.organize) curCard.scrollIntoView({ block: 'nearest' });
  }
  function renderFoot() {
    const $ = (s) => S.el.querySelector(s);
    $('.pg-foot').hidden = !S.organize;
    $('.pg-count').textContent = `${S.picked.size} こ選んでいます`;
    const del = $('.pg-del');
    del.disabled = !S.picked.size;
    del.classList.toggle('danger', S.armed);
    del.textContent = S.armed ? `本当に消す（${S.picked.size} こ）` : '選んだものを消す';
  }
  function changed(msg) {
    render();
    if (S.opts && S.opts.onChanged) S.opts.onChanged(msg);
  }

  /** 開く。opts：{ current（今のポーズの値）, onPick(value), onChanged(message) } */
  function open(opts = {}) {
    if (!S.el) S.el = build();
    S.opts = opts;
    S.organize = !!opts.organize;
    S.picked.clear();
    S.armed = false;
    S.el.hidden = false;
    render();
    S.el.querySelector('.pg-search').focus();
  }
  function close() {
    if (!S.el || S.el.hidden) return;
    S.el.hidden = true;
    if (watcher) watcher.disconnect();
    queue.clear();
    drawn.clear();
    const after = S.opts && S.opts.onClose;
    S.opts = null;
    if (after) after();
  }
  /** ほかの窓で一覧が変わったとき、開いていれば描き直す */
  function refresh() { if (S.el && !S.el.hidden) render(); }

  return { open, close, refresh, get isOpen() { return !!(S.el && !S.el.hidden); } };
})();
