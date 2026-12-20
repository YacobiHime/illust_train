'use strict';
// ポーズを絵で見て選ぶ画面（メイン窓の「3Dモデル」タブと、お手本窓で使う）。
//   ・小さな棒人間の絵と名前で並べる。名前で探す・種類でしぼる・名前順に並べる
//   ・「整理する」で、自分のポーズの名前を変えたり、いくつか選んでまとめて消したりできる
// figure.js・pose-import.js・pose-thumb.js・figure-lib.js の後に読み込む。

const PoseGallery = (() => {
  const L = FigureLib;
  const esc = L.esc;
  const GROUPS = { all: 'すべて', builtin: '組み込み', my: '自分のポーズ', vpd: '前の版の VPD' };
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
          <select class="pg-group" title="種類でしぼる"></select>
          <select class="pg-sort" title="並べ方"><option value="saved">並び：いつもの順</option><option value="name">並び：名前順</option></select>
          <span class="pg-spacer"></span>
          <button class="pg-organize" title="自分のポーズの名前を変えたり、まとめて消したりする">整理する</button>
          <button class="pg-close" title="閉じる（Esc）">閉じる</button>
        </div>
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
    $('.pg-group').addEventListener('change', (e) => { S.group = e.target.value; render(); });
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
    let list = entries().filter((e) => (S.organize ? e.group === 'my' : S.group === 'all' || e.group === S.group));
    if (q) list = list.filter((e) => e.name.toLowerCase().includes(q));
    if (S.sort === 'name') list = list.slice().sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));
    return list;
  }

  function render() {
    const el = S.el;
    const $ = (s) => el.querySelector(s);
    const all = entries();
    const groups = Object.keys(GROUPS).filter((g) => g === 'all' || all.some((e) => e.group === g));
    if (!groups.includes(S.group)) S.group = 'all';
    $('.pg-group').innerHTML = groups.map((g) => `<option value="${g}">${GROUPS[g]}（${g === 'all' ? all.length : all.filter((e) => e.group === g).length}）</option>`).join('');
    $('.pg-group').value = S.group;
    $('.pg-group').disabled = S.organize;
    $('.pg-organize').classList.toggle('on', S.organize);
    $('.pg-organize').textContent = S.organize ? '整理を終わる' : '整理する';
    $('.pg-title').textContent = S.organize ? '自分のポーズを整理する' : 'ポーズを選ぶ';
    $('.pg-help').textContent = S.organize
      ? '名前は、その場で書きかえると変わります。絵を押すと選べるので、選んだものをまとめて消せます（消したポーズは元に戻せません）。'
      : '絵を押すと、そのポーズにします。色は 青＝モデルの左・赤＝右・緑＝体の真ん中。';
    const list = visible();
    const cur = S.opts ? S.opts.current : '';
    $('.pg-grid').innerHTML = list.length ? list.map((e) => `
      <div class="pg-card${e.value === cur ? ' current' : ''}${S.picked.has(e.key) ? ' picked' : ''}${S.organize ? ' organize' : ''}" data-value="${esc(e.value)}" title="${esc(e.tip || e.name)}" tabindex="0">
        ${S.organize ? `<input type="checkbox" class="pg-check" tabindex="-1" ${S.picked.has(e.key) ? 'checked' : ''}>` : ''}
        ${e.bones ? '<canvas class="pg-thumb" width="120" height="150"></canvas>' : '<div class="pg-thumb pg-novpd">VPD</div>'}
        ${S.organize ? `<textarea class="pg-name-in" rows="2" maxlength="40" data-key="${esc(e.key)}" title="名前を変える（Enter で決める）">${esc(e.name)}</textarea>` : `<span class="pg-name">${esc(e.name)}</span>`}
        ${e.group === 'my' && !S.organize ? '' : e.group === 'builtin' && S.group === 'all' ? '<span class="pg-tag">組み込み</span>' : ''}
      </div>`).join('') : `<p class="pg-empty">${S.organize ? '自分のポーズはまだありません。' : '合うポーズがありません。'}</p>`;
    const cards = [...el.querySelectorAll('.pg-card')];
    cards.forEach((card, i) => {
      const c = card.querySelector('canvas');
      if (c) PoseThumb.draw(c, list[i].bones);
    });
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
    const after = S.opts && S.opts.onClose;
    S.opts = null;
    if (after) after();
  }
  /** ほかの窓で一覧が変わったとき、開いていれば描き直す */
  function refresh() { if (S.el && !S.el.hidden) render(); }

  return { open, close, refresh, get isOpen() { return !!(S.el && !S.el.hidden); } };
})();
