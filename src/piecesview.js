'use strict';
// 作品を始める・続きを描く画面：作品の画面のカードと、今日の画面の知らせ。
// 計算は pieces.js。main.js より前に読み込むので、main.js のもの（$, S, esc, save, writeNow, toast, jpDate, dateKey, todayKey,
// loadGallery, armWatch, showTab, renderStart, renderNowFresh, timerIdle, loadFailed）は関数の中でだけ使う。
// 操作のつなぎは bind() で、main.js の起動時に呼ぶ。

const PiecesView = (() => {
  // adding … 始めるための欄を出している、pick … 選んだテンプレート（'' は白紙）、name … 入力中の名前
  // cards … パス → ファイルを調べた結果、busy … 作っている・開いている最中（続けて押されても1回だけにする）
  // reopen … 「もう開いています」と知らせた作品の id（タブを閉じていたときの、開き直すボタンを出す）
  const PV = { adding: false, pick: null, name: '', cards: new Map(), busy: false, reopen: null };

  const pieceById = (id) => S.pieces.find((p) => p.id === id);
  const templateById = (id) => S.piece_templates.find((t) => t.id === id);
  const builtinById = (id) => Pieces.BUILTIN.find((t) => t.id === id);
  const cardOf = (path) => PV.cards.get(path) || null;

  /** ファイルのようすを調べて、描き直す（作品の画面を開いたとき・フォルダの中が変わったとき） */
  async function refresh() {
    render();
    if (!Backend.isTauri) return;
    const paths = [...S.pieces, ...S.piece_templates].map((x) => x.path);
    if (!paths.length) return;
    const list = await Backend.pieceCards(paths).catch(() => []);
    for (const c of list) PV.cards.set(c.path, c);
    render();
  }

  // ---------- 作品の画面 ----------
  /** 見本の絵。無いときは代わりの言葉 */
  function thumb(path, none) {
    const c = cardOf(path);
    return `<div class="pv-thumb">${c && c.preview ? `<img loading="lazy" src="${esc(Backend.fileSrc(c.preview))}" alt="">` : `<span class="muted small-text">${esc(none)}</span>`}</div>`;
  }

  function pieceHtml(p) {
    const c = cardOf(p.path);
    const st = Pieces.stateOf(p, c);
    const when = st === 'missing' ? '<span class="danger-text">ファイルが見つかりません</span>'
      : st === 'untouched' ? 'まだ保存していません'
        : st === 'saved' ? `最後の保存 ${esc(jpDate(dateKey(new Date(c.mtime))))}` : '';
    const file = Pieces.baseName((c && c.file) || p.path);
    const btns = [];
    if (st !== 'missing') btns.push(`<button class="small ${p.done ? '' : 'primary'}" data-action="pv-open" data-id="${esc(p.id)}">${p.done ? 'SAI2 で開く' : '続きを描く'}</button>`);
    if (st !== 'missing' && PV.reopen === p.id) btns.push(`<button class="small" data-action="pv-reopen" data-id="${esc(p.id)}">SAI2 で閉じていたら、開き直す</button>`);
    if (p.done) btns.push(`<button class="small ghost" data-action="pv-undone" data-id="${esc(p.id)}">描きかけに戻す</button>`);
    else if (st !== 'missing') btns.push(`<button class="small" data-action="pv-done" data-id="${esc(p.id)}">完成にする</button>`);
    btns.push(`<button class="small ghost" data-action="pv-remove" data-id="${esc(p.id)}" title="この一覧から外す（ファイルは消えません）">一覧から外す</button>`);
    return `<div class="pv-piece">
      ${thumb(p.path, st === 'missing' ? '—' : 'まだ絵がありません')}
      <div class="pv-text">
        <div class="pv-name">${esc(p.name)}</div>
        <div class="muted small-text">${esc(p.template_name || '白紙')}・${p.started ? `${esc(jpDate(p.started))}に開始` : ''}${p.done ? `・${esc(jpDate(p.done))}に完成` : ''}</div>
        <div class="muted small-text">${when}</div>
        <div class="muted small-text pv-file" title="${esc((c && c.file) || p.path)}">${esc(file)}</div>
        <div class="pv-buttons">${btns.join('')}</div>
      </div>
    </div>`;
  }

  function formHtml() {
    const tile = (id, name, inner, missing, own) => `<div class="pv-tile ${PV.pick === id ? 'on' : ''} ${missing ? 'missing' : ''}">
        <button class="pv-pick" data-action="pv-pick" data-id="${esc(id)}" aria-pressed="${PV.pick === id}">${inner}<span>${esc(name)}</span></button>
        ${missing ? `<button class="link small" data-action="pv-relink" data-id="${esc(id)}">見つかりません。選び直す</button>` : ''}
        ${own ? `<button class="link small muted" data-action="pv-tpl-remove" data-id="${esc(id)}" title="登録をやめる（ファイルは消えません）">外す</button>` : ''}
      </div>`;
    const tiles = S.piece_templates.map((t) => {
      const c = cardOf(t.path);
      return tile(t.id, t.name, thumb(t.path, Pieces.baseName(t.path)), !!(c && !c.exists), true);
    });
    const builtin = Pieces.BUILTIN.map((t) => tile(t.id, t.name, `<div class="pv-thumb"><img src="${esc(t.thumb)}" alt=""></div>`));
    const own = templateById(PV.pick);
    const about = builtinById(PV.pick) ? builtinById(PV.pick).note
      : !own ? '設定の「大きさ」の、何も描いていないキャンバス'
        : /\.psd$/i.test(own.path) ? '' : 'SAI2 形式には「ここに描く」レイヤーを足せません。SAI2 で PSD に保存し直して登録すると足せます';
    return `<div class="pv-form">
      <div class="field-label">はじめから入っているテンプレート</div>
      <div class="pv-tiles">${builtin.join('')}
        ${tile('', '白紙', '<div class="pv-thumb"><span class="muted small-text">設定の「大きさ」で作る</span></div>')}
      </div>
      <div class="field-label">自分のテンプレート</div>
      <div class="pv-tiles">${tiles.join('')}
        <button class="pv-tile pv-add" data-action="pv-tpl-add">＋ テンプレートを足す<span class="muted small-text">PSD・SAI2（いくつでも選べます）</span></button>
      </div>
      <p class="note pv-about">${esc(about)}</p>
      <label class="field-label" for="pv-name">作品の名前</label>
      <div class="pv-start">
        <input id="pv-name" type="text" maxlength="${Pieces.NAME_MAX}" value="${esc(PV.name)}" placeholder="例：夏の一枚">
        <button class="primary" data-action="pv-create" ${PV.busy ? 'disabled' : ''}>作って SAI2 で開く</button>
        <button class="ghost" data-action="pv-cancel">やめる</button>
      </div>
      <p class="note">紙とは別の「ここに描く」レイヤーを選んだ状態で開くので、そのまま描き始められます。もとのテンプレートは変わりません。書き出す前に、ガイドのレイヤーは非表示にしてください。</p>
    </div>`;
  }

  function render() {
    // 今日の画面の知らせも合わせる
    if (typeof renderStart === 'function') renderStart();
    const el = $('#pieces-card');
    if (!el) return;
    const act = Pieces.active(S.pieces);
    const fin = Pieces.finished(S.pieces);
    const off = Pieces.hidden(S.pieces);
    const old = $('#pv-name');
    const focused = old && document.activeElement === old ? [old.selectionStart, old.selectionEnd] : null;
    const isOpen = (c) => ((el.querySelector(c) || {}).open ? 'open' : '');
    const [finOpen, offOpen] = [isOpen('.pv-finished'), isOpen('.pv-hidden')];
    el.innerHTML = `<div class="card-head"><h2>作品づくり</h2>
        ${PV.adding ? '' : '<button class="small primary" data-action="pv-add">作品を始める</button>'}</div>
      ${PV.adding ? formHtml() : ''}
      ${act.length ? `<div class="pv-list">${act.map(pieceHtml).join('')}</div>`
        : PV.adding ? '' : '<p class="note">キャラ設定画・一枚絵・4コマなど、何日もかけて仕上げる絵はここから始めます。次の日も「続きを描く」で同じファイルを開けます。</p>'}
      ${fin.length ? `<details class="pv-more pv-finished" ${finOpen}><summary>完成した作品（${fin.length}）</summary><div class="pv-list">${fin.map(pieceHtml).join('')}</div></details>` : ''}
      ${off.length ? `<details class="pv-more pv-hidden" ${offOpen}><summary>一覧から外した作品（${off.length}）</summary>
        ${off.map((p) => `<div class="fx-done"><span>${esc(p.name)}</span><span class="muted small-text">${esc(Pieces.baseName(p.path))}</span>
          <button class="small ghost" data-action="pv-restore" data-id="${esc(p.id)}">戻す</button></div>`).join('')}</details>` : ''}`;
    // 名前を入れている途中で描き直しても、続けて入れられるように
    if (focused && $('#pv-name')) {
      $('#pv-name').focus();
      $('#pv-name').setSelectionRange(focused[0], focused[1]);
    }
  }

  // ---------- 今日の画面 ----------
  /** 始めるカード・今日はOKのカードに出す、描きかけの作品（最後に開いたもの） */
  function startLine(done) {
    const act = Pieces.active(S.pieces);
    if (!act.length || !Backend.isTauri) return '';
    const p = act[0];
    const more = act.length > 1 ? `（ほか${act.length - 1}）` : '';
    return done
      ? `<button class="small" data-action="pv-open" data-id="${esc(p.id)}">作品「${esc(p.name)}」の続きを描く</button>`
      : `<p class="nudge">描きかけの作品：${esc(p.name)}${more} <button class="link small" data-action="pv-open" data-id="${esc(p.id)}">続きを描く</button><button class="link small muted" data-action="pv-show">一覧を見る</button></p>`;
  }

  /** 自由描きの時間に出すボタン */
  function nowButton() {
    const p = Backend.isTauri && Pieces.active(S.pieces)[0];
    return p ? `<button class="small" data-action="pv-open" data-id="${esc(p.id)}" title="自由描きの時間を、作品づくりに使う">作品「${esc(p.name)}」の続きを描く</button>` : '';
  }

  // ---------- 操作 ----------
  /** 記録を読めなかったときは、作っても覚えておけないので始めない */
  function usable() {
    if (!Backend.isTauri) { toast('アプリ版（Tauri）で使えます'); return false; }
    if (loadFailed) { toast('記録を読めなかったので、いまは作品を始められません。アプリを起動し直してください'); return false; }
    return true;
  }

  function openForm() {
    PV.adding = true;
    PV.name = '';
    if (PV.pick === null || (PV.pick && !templateById(PV.pick) && !builtinById(PV.pick))) PV.pick = S.piece_templates.length ? S.piece_templates[0].id : '';
    render();
    $('#pv-name').focus();
  }

  async function addTemplates() {
    if (!usable()) return;
    const paths = await Backend.pickFiles('作品のテンプレート', 'テンプレート（PSD・SAI2）', Pieces.EXTS);
    if (!paths.length) return;
    const r = Pieces.addTemplates(S.piece_templates, paths);
    if (!r.added) { toast('そのファイルは、もう登録してあります'); return; }
    PV.pick = r.list[S.piece_templates.length].id;
    S.piece_templates = r.list;
    save(true);
    await refresh();
  }

  async function relinkTemplate(id) {
    const t = templateById(id);
    if (!t || !usable()) return;
    const [path] = await Backend.pickFiles(`「${t.name}」のファイル`, 'テンプレート（PSD・SAI2）', Pieces.EXTS);
    if (!path) return;
    // このテンプレートから始めた作品は、まだ描いていないかを見比べる相手も新しい場所にする
    for (const p of S.pieces) if (Pieces.samePath(p.template, t.path)) p.template = path;
    t.path = path;
    save(true);
    await refresh();
  }

  function removeTemplate(id) {
    const t = templateById(id);
    if (!t) return;
    S.piece_templates = S.piece_templates.filter((x) => x !== t);
    if (PV.pick === id) PV.pick = S.piece_templates.length ? S.piece_templates[0].id : '';
    save(true);
    render();
    toast(`「${t.name}」の登録を外しました（ファイルはそのままです）`);
  }

  async function create() {
    if (PV.busy || !usable()) return;
    const name = Pieces.cleanName($('#pv-name').value);
    if (!name) { toast('作品の名前を入れてください'); $('#pv-name').focus(); return; }
    const b = builtinById(PV.pick);
    const t = b ? { name: b.name, path: b.id } : PV.pick ? templateById(PV.pick) : null;
    PV.name = name;
    PV.busy = true;
    render();
    try {
      await writeNow(); // Rust 側は、最後に保存した設定（置く場所・大きさ）を使う
      const made = await Backend.createPiece(name, t ? t.path : null);
      const p = {
        id: Pieces.newId(S.pieces, 'p'), name, path: made.path, template: t ? t.path : '', template_name: t ? t.name : '',
        started: todayKey, opened: todayKey, done: '', born: made.born, hidden: false,
      };
      S.pieces.push(p);
      // 作品の画面のフォルダが未設定なら、作品を置いたフォルダにする（毎日のキャンバスと同じ）
      if (!S.settings.watch_dir && !(await armWatch(made.dir))) S.settings.watch_dir = made.dir;
      save(true);
      await writeNow();
      PV.adding = false;
      PV.name = '';
      await openInSai2(p, false, `「${name}」を作りました。`, made.layer ? '。「ここに描く」レイヤーを選んであります' : '');
    } catch (e) {
      toast(String(e));
    } finally {
      PV.busy = false;
      if ($('#page-gallery').classList.contains('active')) loadGallery().catch(() => {});
      await refresh();
    }
  }

  /** SAI2 で開いて、結果を知らせる */
  async function openInSai2(p, again, lead = '', tail = '') {
    const r = await Backend.openPiece(p.path, again);
    if (r.found_exe) { S.settings.sai2_exe = r.found_exe; save(true); }
    const fname = Pieces.baseName(r.file || p.path);
    PV.reopen = r.already_open ? p.id : null;
    if (r.launched || r.opened || r.already_open) {
      p.opened = todayKey;
      save(true);
    }
    if (r.already_open) toast(`${lead}「${p.name}」は SAI2 でもう開いています。SAI2 のタブで「${fname}」に切り替えてください`);
    else if (r.launched || r.opened) toast(`${lead}SAI2 で開きました（${fname}）${tail}`);
    else toast(`${lead}${(r.notes || []).join(' ') || 'SAI2 で開けませんでした'}`);
  }

  async function open(id, again) {
    const p = pieceById(id);
    if (!p || PV.busy || !usable()) return;
    PV.busy = true;
    try {
      await writeNow();
      await openInSai2(p, again);
    } catch (e) {
      toast('SAI2 で開けませんでした：' + e);
    } finally {
      PV.busy = false;
      await refresh();
    }
  }

  function setDone(id, on) {
    const p = pieceById(id);
    if (!p) return;
    p.done = on ? todayKey : '';
    save(true);
    render();
    if (!timerIdle()) renderNowFresh();
    toast(on ? `「${p.name}」を完成にしました。おつかれさまでした！` : `「${p.name}」を描きかけに戻しました`);
  }

  function setHidden(id, on) {
    const p = pieceById(id);
    if (!p) return;
    p.hidden = on;
    save(true);
    render();
    if (!timerIdle()) renderNowFresh();
    toast(on ? `「${p.name}」を一覧から外しました（ファイルはフォルダに残っています。下の「一覧から外した作品」から戻せます）` : `「${p.name}」を一覧に戻しました`);
  }

  function bind() {
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-action^="pv-"]');
      if (!btn) return;
      const id = btn.dataset.id;
      const fail = (e) => toast(String(e));
      switch (btn.dataset.action) {
        case 'pv-add': if (usable()) openForm(); break;
        case 'pv-cancel': PV.adding = false; PV.name = ''; render(); break;
        case 'pv-pick': PV.pick = id; render(); break;
        case 'pv-tpl-add': addTemplates().catch(fail); break;
        case 'pv-relink': relinkTemplate(id).catch(fail); break;
        case 'pv-tpl-remove': removeTemplate(id); break;
        case 'pv-create': create().catch(fail); break;
        case 'pv-open': open(id, false).catch(fail); break;
        case 'pv-reopen': open(id, true).catch(fail); break;
        case 'pv-done': setDone(id, true); break;
        case 'pv-undone': setDone(id, false); break;
        case 'pv-remove': setHidden(id, true); break;
        case 'pv-restore': setHidden(id, false); break;
        case 'pv-show': showTab('gallery'); break;
        default: break;
      }
    });
    document.addEventListener('input', (ev) => {
      if (ev.target.id === 'pv-name') PV.name = ev.target.value;
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.target.id !== 'pv-name' || ev.key !== 'Enter' || ev.isComposing) return;
      ev.preventDefault();
      create().catch((e) => toast(String(e)));
    });
  }

  return { bind, render, refresh, startLine, nowButton };
})();
