'use strict';
// 定点観測の画面：今日の画面のカード（今月まだ描いていないお題）と、作品の画面の月ごとの並び。
// 計算は fixed.js。main.js より前に読み込むので、main.js のもの（$, S, G, save, toast, loadGallery,
// artSrc, kindOf, jpDate, todayKey, showTab, renderCompare, chime, esc, dayRecord, okMs, renderStreak, renderStart）は関数の中でだけ使う。
// 操作のつなぎは bind() で、main.js の起動時に呼ぶ。

const FixedView = (() => {
  // running … はかっているお題の id、end … 終わる時刻、finished … 時間になった（描き終えた）お題の id
  // editing … 編集しているお題の id（'new' は足すとき）
  const FX = { running: null, start: 0, end: 0, iv: null, finished: null, editing: null, loadTried: false };

  const monthLabel = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    return `${y}年${m}月`;
  };
  const clock = (ms) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  const themeById = (id) => S.fixed_themes.find((t) => t.id === id);
  const nowMonth = () => Fixed.monthOf(todayKey);

  /** 今日の画面と作品の画面の両方を描き直す */
  function render() {
    renderToday();
    renderGallery();
    // 始めるカードの知らせも合わせる（作品の一覧を読み終えたとき・絵を付けたとき）
    if (typeof renderStart === 'function') renderStart();
  }

  // ---------- 今日の画面 ----------
  function compareButtons(t) {
    const prev = Fixed.pair(t.id, S.artworks, G.items, 'prev');
    const first = Fixed.pair(t.id, S.artworks, G.items, 'first');
    const b = [];
    if (prev) b.push(`<button class="small" data-action="fx-compare" data-id="${esc(t.id)}" data-which="prev">前の月と比べる</button>`);
    if (first && (!prev || first[0] !== prev[0])) b.push(`<button class="small ghost" data-action="fx-compare" data-id="${esc(t.id)}" data-which="first">最初の絵と比べる</button>`);
    return b.join('');
  }

  function renderToday() {
    const el = $('#fixed-today');
    if (!el) return;
    const themes = Fixed.active(S.fixed_themes);
    if (!themes.length) { el.hidden = true; return; }
    el.hidden = false;
    // 作品の一覧がまだなら読む（今月描いたかどうかを知るため）
    if (Backend.isTauri && S.settings.watch_dir && !G.items.length && !FX.loadTried) {
      FX.loadTried = true;
      loadGallery().catch(() => {});
    }
    const month = nowMonth();
    const pend = Fixed.pending(S.fixed_themes, S.artworks, G.items, month);
    const done = themes.filter((t) => !pend.includes(t));
    const head = `<div class="card-head"><h2>今月の定点観測（${Number(month.slice(5))}月）</h2>
      <span class="muted small-text">${done.length}/${themes.length}</span></div>`;
    if (!S.settings.watch_dir) {
      el.innerHTML = `${head}<p class="note">月に1回、同じお題を描いて並べ、上達を見ます。作品の画面で、SAI2から書き出すフォルダを選ぶと使えます。</p>`;
      return;
    }
    let body = '';
    if (pend.length) {
      body += `<p class="note">月に1回、同じお題を<b>同じ条件</b>（キャンバスの大きさ・ペン・時間）で描きます。資料は見ずに。
        前の月の絵は、描き終わるまで見ないでください（前の自分の絵に引っぱられないように）。</p>`;
      body += pend.map((t) => {
        let ctl;
        if (FX.running === t.id) {
          ctl = `<span class="fx-clock" id="fx-clock">${clock(FX.end - Date.now())}</span>
            <button class="small primary" data-action="fx-stop" data-id="${esc(t.id)}">描き終えた</button>
            <button class="small ghost" data-action="fx-cancel-timer">やめる</button>`;
        } else if (FX.finished === t.id) {
          ctl = `<span class="fx-next">SAI2から書き出したら →</span>
            <button class="small primary" data-action="fx-assign" data-id="${esc(t.id)}">いちばん新しい作品をこのお題にする</button>`;
        } else {
          ctl = `<button class="small primary" data-action="fx-start" data-id="${esc(t.id)}">${t.minutes}分はかって描く</button>
            <button class="small ghost" data-action="fx-assign" data-id="${esc(t.id)}" title="もう描いて書き出した絵を、このお題の今月の絵にする">描いた絵を付ける</button>`;
        }
        return `<div class="fx-task">
          <div class="fx-task-name">${esc(t.name)} <span class="muted">${t.minutes}分</span></div>
          ${t.desc ? `<div class="fx-task-desc">${esc(t.desc)}</div>` : ''}
          <div class="fx-task-ctl">${ctl}</div>
        </div>`;
      }).join('');
    } else {
      body += '<p class="fx-alldone">今月の分は描きました。前の月の絵と見比べて、変わったところを1行メモに残すと効きます。</p>';
    }
    if (done.length) {
      body += `<div class="fx-done-list">${done.map((t) => `<div class="fx-done">
        <span>✓ ${esc(t.name)}</span>${compareButtons(t)}</div>`).join('')}</div>`;
    }
    el.innerHTML = head + body;
  }

  function tick() {
    if (!FX.running) return;
    const left = FX.end - Date.now();
    const c = document.getElementById('fx-clock');
    if (c) c.textContent = clock(left);
    if (left <= 0) {
      const t = themeById(FX.running);
      stopTimer(true);
      chime('done');
      toast(`${t ? `「${t.name}」の` : ''}時間です。SAI2から書き出して、「いちばん新しい作品をこのお題にする」を押してください`);
    }
  }

  function startTimer(id) {
    const t = themeById(id);
    if (!t) return;
    stopTimer(false);
    FX.running = id;
    FX.finished = null;
    FX.start = Date.now();
    FX.end = FX.start + t.minutes * 60000;
    FX.iv = setInterval(tick, 500);
    renderToday();
  }

  /** finished=true なら「書き出したら」の表示にする。はかった時間は今日の描いた時間に足す */
  function stopTimer(finished) {
    if (FX.iv) clearInterval(FX.iv);
    FX.iv = null;
    if (FX.running) creditTime(Math.min(Date.now(), FX.end) - FX.start);
    if (finished && FX.running) FX.finished = FX.running;
    FX.running = null;
    renderToday();
  }

  /** 定点観測で描いた時間も、今日描いた時間に数える（決めた時間を越えたら「今日はOK」） */
  function creditTime(ms) {
    const sec = Math.floor(ms / 1000);
    if (sec <= 0) return;
    const rec = dayRecord(todayKey);
    rec.draw_sec = (rec.draw_sec || 0) + sec;
    if (sec * 1000 >= okMs() && !rec.ok) {
      rec.ok = true;
      rec.rest = false; // 描いたので、休み券は使わなかったことにする
    }
    save(true);
    renderStreak();
    renderStart();
  }

  /** いちばん新しい作品を、そのお題の今月の絵にする */
  async function assignLatest(id) {
    const t = themeById(id);
    if (!t) return;
    if (!Backend.isTauri || !S.settings.watch_dir) { toast('作品の画面で、書き出すフォルダを選んでください'); return; }
    await loadGallery(); // 書き出したばかりの絵を読む
    const latest = G.items.find((i) => kindOf(i) !== 'piece'); // 何日もかけて描く作品は、定点観測の絵にしない
    if (!latest) { toast('作品のフォルダに画像がありません。SAI2から書き出してください'); return; }
    if (Fixed.monthOf(latest.date) !== nowMonth()) {
      toast(`いちばん新しい作品（${jpDate(latest.date)}「${latest.rel}」）が今月の絵ではありません。書き出してから押してください`);
      return;
    }
    const meta = S.artworks[latest.rel] || { kind: '', note: '', fixed: '' };
    if (meta.fixed && meta.fixed !== id) {
      const other = themeById(meta.fixed);
      toast(`「${latest.rel}」はもう「${other ? other.name : '別のお題'}」の絵です。違うときは作品を開いて選び直してください`);
      return;
    }
    S.artworks[latest.rel] = { kind: meta.kind || '', note: meta.note || '', fixed: id };
    save(true);
    FX.finished = null;
    render();
    toast(`「${latest.rel}」を「${t.name}」の${Number(nowMonth().slice(5))}月の絵にしました`);
  }

  function compare(id, which) {
    const p = Fixed.pair(id, S.artworks, G.items, which);
    if (!p) { toast(which === 'prev' ? '前に描いた月の絵がまだありません' : '比べるには2枚以上必要です'); return; }
    G.compare = p;
    showTab('gallery');
    renderCompare();
    const c = $('#compare');
    if (c) c.scrollIntoView({ behavior: 'smooth' });
  }

  // ---------- 作品の画面 ----------
  function form(t) {
    const id = t ? t.id : 'new';
    return `<div class="fx-form">
      <label class="field-label">お題<input id="fx-name" type="text" maxlength="40" value="${esc(t ? t.name : '')}" placeholder="例：箱と円柱を10個"></label>
      <label class="field-label">描き方<input id="fx-desc" type="text" maxlength="120" value="${esc(t ? t.desc : '')}" placeholder="例：何も見ずに、いろいろな向きで"></label>
      <label class="field-label fx-min">時間（分）<input id="fx-min" type="number" min="1" max="120" value="${t ? t.minutes : 15}"></label>
      <div class="fx-form-buttons">
        <button class="small primary" data-action="fx-save" data-id="${esc(id)}">保存</button>
        <button class="small ghost" data-action="fx-cancel-edit">やめる</button>
        ${t ? `<button class="small ghost danger-text" data-action="fx-archive" data-id="${esc(id)}" title="このお題をやめる（描いた絵と記録は残る）">このお題をやめる</button>` : ''}
      </div>
    </div>`;
  }

  function row(t) {
    if (!Backend.isTauri || !S.settings.watch_dir) return '<p class="note">作品のフォルダを選ぶと、ここに月ごとに並びます。</p>';
    const tl = Fixed.timeline(t, S.artworks, G.items, nowMonth());
    const cells = tl.months.map((m, i) => {
      const last = m.items[m.items.length - 1];
      const cell = last
        ? `<button class="thumb fx-thumb" data-action="open-art" data-rel="${esc(last.rel)}" title="${esc(last.rel)}">
            <img loading="lazy" src="${esc(artSrc(last))}" alt="">${m.items.length > 1 ? `<span class="fx-more">+${m.items.length - 1}</span>` : ''}</button>`
        : '<div class="fx-blank">—</div>';
      const gap = tl.gap && i === 0 ? '<div class="fx-cell fx-gap">…</div>' : '';
      return `<div class="fx-cell${m.month === nowMonth() ? ' now' : ''}"><div class="fx-month">${monthLabel(m.month)}</div>${cell}</div>${gap}`;
    });
    return `<div class="fx-row">${cells.join('')}</div>`;
  }

  function renderGallery() {
    const el = $('#fixed-card');
    if (!el) return;
    const themes = Fixed.active(S.fixed_themes);
    const archived = S.fixed_themes.filter((t) => t.archived);
    const parts = themes.map((t) => `<div class="fx-theme">
      <div class="fx-theme-head">
        <div><b>${esc(t.name)}</b> <span class="muted">${t.minutes}分</span>${t.desc ? `<div class="muted small-text">${esc(t.desc)}</div>` : ''}</div>
        <div class="fx-theme-buttons">${compareButtons(t)}<button class="small ghost" data-action="fx-edit" data-id="${esc(t.id)}">編集</button></div>
      </div>
      ${FX.editing === t.id ? form(t) : ''}
      ${row(t)}
    </div>`);
    el.innerHTML = `<div class="card-head"><h2>定点観測</h2>
        <button class="small" data-action="fx-add">お題を足す</button></div>
      <p class="note">月に1回、同じお題を同じ条件で描いて、月ごとに並べます。今日の画面から描いて付けるか、作品を開いて「定点観測」でお題を選びます。</p>
      ${FX.editing === 'new' ? form(null) : ''}
      ${parts.join('') || '<p class="note">お題がありません。「お題を足す」で作ってください。</p>'}
      ${archived.length ? `<details class="fx-archived"><summary>やめたお題（${archived.length}）</summary>
        ${archived.map((t) => `<div class="fx-done"><span>${esc(t.name)}</span>
          <button class="small ghost" data-action="fx-restore" data-id="${esc(t.id)}">戻す</button></div>`).join('')}</details>` : ''}`;
  }

  function saveForm(id) {
    const t = Fixed.cleanTheme({
      name: $('#fx-name').value,
      desc: $('#fx-desc').value,
      minutes: $('#fx-min').value,
    });
    if (!t) { toast('お題の名前を入れてください'); return; }
    if (id === 'new') {
      S.fixed_themes.push({ ...t, id: Fixed.newId(S.fixed_themes), added: todayKey, archived: false });
    } else {
      const cur = themeById(id);
      if (!cur) return;
      Object.assign(cur, { name: t.name, desc: t.desc, minutes: t.minutes });
    }
    FX.editing = null;
    save(true);
    render();
  }

  function setArchived(id, on) {
    const t = themeById(id);
    if (!t) return;
    t.archived = on;
    if (on && FX.running === id) stopTimer(false);
    if (on && FX.finished === id) FX.finished = null;
    FX.editing = null;
    save(true);
    render();
    toast(on ? `「${t.name}」をやめました（描いた絵はそのまま。下の「やめたお題」から戻せます）` : `「${t.name}」を戻しました`);
  }

  /** 今月まだ描いていないお題（作品のフォルダを読めているときだけ。分からなければ空） */
  function pendingNow() {
    if (!Backend.isTauri || !S.settings.watch_dir || !G.items.length) return [];
    return Fixed.pending(S.fixed_themes, S.artworks, G.items, nowMonth());
  }

  /** 始めるカード・今日はOKのカードに出す、短い知らせ */
  function startLine(done) {
    const p = pendingNow();
    if (!p.length) return '';
    const names = p.map((t) => esc(t.name.replace(/（.*?）/g, ''))).join('・');
    return done
      ? `<button class="small" data-action="fx-show">今月の定点観測（あと${p.length}）</button>`
      : `<p class="nudge">今月の定点観測がまだです：${names} <button class="link small" data-action="fx-show">見る</button></p>`;
  }

  /** 作品の詳しい画面の「定点観測」の選択肢 */
  function modalOptions(current) {
    const list = S.fixed_themes.filter((t) => !t.archived || t.id === current);
    return `<option value="">なし</option>${list.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}${t.archived ? '（やめたお題）' : ''}</option>`).join('')}`;
  }

  function bind() {
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-action^="fx-"]');
      if (!btn) return;
      const id = btn.dataset.id;
      switch (btn.dataset.action) {
        case 'fx-start': startTimer(id); break;
        case 'fx-stop': stopTimer(true); break;
        case 'fx-cancel-timer': stopTimer(false); break;
        case 'fx-assign': assignLatest(id).catch((e) => toast(String(e))); break;
        case 'fx-compare': compare(id, btn.dataset.which); break;
        case 'fx-add': FX.editing = 'new'; renderGallery(); $('#fx-name').focus(); break;
        case 'fx-edit': FX.editing = FX.editing === id ? null : id; renderGallery(); break;
        case 'fx-cancel-edit': FX.editing = null; renderGallery(); break;
        case 'fx-save': saveForm(id); break;
        case 'fx-archive': setArchived(id, true); break;
        case 'fx-restore': setArchived(id, false); break;
        default: break;
      }
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || ev.isComposing || !ev.target.closest || !ev.target.closest('.fx-form')) return;
      const b = ev.target.closest('.fx-form').querySelector('[data-action="fx-save"]');
      if (b) { ev.preventDefault(); saveForm(b.dataset.id); }
    });
  }

  return { bind, render, renderToday, renderGallery, modalOptions, startLine };
})();
