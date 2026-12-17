'use strict';
// お手本窓の「人体」モードの操作とドリル。3D の表示は figure3d.js（window.Figure3D）が受け持つ。
// reference.js の後に読み込み、そこの $・P・savePrefs・beep・setOverlay・setThrough・through などを使う。
// 記録はメイン窓が書く（1つ答え合わせするたびに 'figure:record' で送る）。

const FigureUI = (() => {
  const F = { phase: 'idle', idx: 0, cur: null, endsAt: 0, lookUntil: 0, score: null, tags: [], results: [], wasThrough: false };
  const ready = () => !!(window.Figure3D && window.Figure3D.ready);
  const fp = () => P.figure;

  function fill() {
    $('#f-pose').innerHTML = Figure.POSES.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('');
    $('#f-level').innerHTML = Object.entries(Figure.LEVELS).map(([k, l]) => `<option value="${k}">${esc(l.label)}</option>`).join('');
    $('#f-show').innerHTML = Object.entries(Figure.SHOWS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('');
    $('#f-lens').innerHTML = Figure.LENSES.map((mm) => `<option value="${mm}">${mm}mm</option>`).join('');
    const f = fp();
    $('#f-model').value = f.model;
    $('#f-pose').value = f.pose;
    $('#f-look').value = f.look;
    $('#f-lens').value = String(f.lens);
    $('#f-structure').checked = !!f.structure;
    $('#f-level').value = f.level;
    $('#f-show').value = f.show;
    $('#f-sec').value = String(f.sec);
    $('#f-count').value = String(f.count);
  }

  /** 3D 側に、今の設定を渡す（ドリル中はドリルのお題を優先） */
  async function sync() {
    if (!ready()) return;
    const f = fp();
    const G3 = window.Figure3D;
    G3.setLook(f.look);
    if (F.phase === 'idle') {
      G3.setView({ yaw: f.yaw, pitch: f.pitch, lens: f.lens, light: f.light, zoom: 1 });
      G3.setStructure(!!f.structure);
      G3.setVisible(true);
      G3.setInteractive(true);
    }
    try {
      await G3.setModel(f.model);
      if (F.phase === 'idle' && G3.pose !== f.pose) G3.setPose(f.pose);
    } catch (e) {
      toast(`モデルを読み込めませんでした：${e && e.message ? e.message : e}`);
    }
    renderInfo();
  }

  function renderInfo() {
    const on = document.body.dataset.mode === 'figure';
    const el = $('#f-info');
    if (!on || !ready()) { el.hidden = true; return; }
    el.hidden = false;
    const v = window.Figure3D.view();
    if (F.phase === 'idle') {
      const pose = Figure.POSE[window.Figure3D.pose] || Figure.POSE.stand;
      el.innerHTML = `<b>${esc(pose.label)}</b>　${esc(Figure.describe(v))}<br><span class="muted">ドラッグで回す・Shift＋ドラッグで光・ホイールで寄る</span>`;
    } else {
      el.innerHTML = `<b>${esc(Figure.describe(v))}</b>`;
    }
  }

  function render() {
    const on = document.body.dataset.mode === 'figure';
    const idle = F.phase === 'idle';
    $('#f-intro').hidden = !on || !idle || !$('#f-done').hidden || !!fp().introSeen;
    $('#f-prompt').hidden = !on || (F.phase !== 'draw' && F.phase !== 'look');
    $('#f-check').hidden = !on || F.phase !== 'check' || through;
    if (!on) $('#f-done').hidden = true;
    const n = Number(fp().count);
    $('#f-status').textContent = idle ? '' : `${Math.min(F.idx + 1, n)} / ${n}`;
    $('#f-start').hidden = !idle;
    $('#f-stop').hidden = idle;
    for (const id of ['#f-level', '#f-show', '#f-sec', '#f-count', '#f-model', '#f-pose', '#f-lens', '#f-random', '#f-front']) $(id).disabled = !idle;
    renderInfo();
  }

  // ---------- ドリル ----------
  function tick() {
    if (F.phase !== 'draw' && F.phase !== 'look') return;
    const now = Date.now();
    if (F.phase === 'look') {
      const s = Math.ceil(Math.max(0, F.lookUntil - now) / 1000);
      $('#f-time').textContent = `覚える ${s}`;
      $('#f-time').classList.toggle('soon', s <= 3);
      $('#f-drawn').hidden = true;
      if (now >= F.lookUntil) {
        F.phase = 'draw';
        F.endsAt = now + Number(fp().sec) * 1000;
        window.Figure3D.setVisible(false);
        beep();
        render();
      }
      return;
    }
    $('#f-drawn').hidden = false;
    const left = Math.max(0, F.endsAt - now);
    const s = Math.ceil(left / 1000);
    $('#f-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    $('#f-time').classList.toggle('soon', s <= 5);
    if (left <= 0) toCheck();
  }
  setInterval(tick, 200);

  function start() {
    if (!ready()) { toast('3D の準備がまだです。少し待ってください'); return; }
    set('introSeen', true);
    F.idx = 0;
    F.results = [];
    F.cur = null;
    F.wasThrough = false;
    $('#f-done').hidden = true;
    next();
  }

  async function next() {
    const f = fp();
    const pose = Figure.pickPose(Math.random, F.cur && F.cur.pose);
    const v = Figure.randomView(f.level);
    F.cur = { pose, ...v };
    F.score = null;
    F.tags = [];
    const G3 = window.Figure3D;
    G3.setInteractive(false);
    G3.setStructure(false);
    G3.setVisible(true);
    G3.setPose(pose, { jitter: 0.6 });
    G3.setView({ ...v, zoom: 1 });
    const now = Date.now();
    if (f.show === 'memory') {
      F.phase = 'look';
      F.lookUntil = now + Figure.MEMORY_MS;
    } else {
      F.phase = 'draw';
      F.endsAt = now + Number(f.sec) * 1000;
    }
    $('#f-words').textContent = `${Figure.POSE[pose].label}・${Figure.describe(v)}`;
    render();
    tick();
    if (F.wasThrough && !through) { F.wasThrough = false; await setThrough(true); }
  }

  async function toCheck() {
    if (F.phase !== 'draw' && F.phase !== 'look') return;
    F.phase = 'check';
    beep();
    const G3 = window.Figure3D;
    G3.setVisible(true);
    G3.setStructure(true);
    if (through) { F.wasThrough = true; await setThrough(false); }
    const pose = Figure.POSE[F.cur.pose];
    $('#f-check-words').textContent = `${pose.label}・${Figure.describe(F.cur)}`;
    $('#f-pose-tip').textContent = `見るところ：${pose.tip}`;
    renderCheck();
    render();
  }

  function renderCheck() {
    $('#f-check').classList.toggle('folded', !!fp().fold);
    $('#f-fold').textContent = fp().fold ? 'ひらく' : 'たたむ';
    $('#f-scores').innerHTML = Figure.SCORES.map((s) => `<button data-score="${s.v}" class="${F.score === s.v ? 'on' : ''}">${s.label}</button>`).join('');
    $('#f-tags').innerHTML = Figure.TAGS.map((t) => `<button data-tag="${t.id}" class="${F.tags.includes(t.id) ? 'on' : ''}" title="${esc(t.tip)}">${esc(t.label)}</button>`).join('');
    const last = F.tags[F.tags.length - 1];
    $('#f-tip').textContent = last ? `次は：${Figure.TAG[last].tip}` : '';
    $('#f-msg').textContent = '';
    $('#f-next').textContent = F.idx + 1 >= Number(fp().count) ? '記録して終わる' : '記録して次へ';
  }

  function record() {
    if (F.phase !== 'check') return;
    if (F.score === null) { $('#f-msg').textContent = 'どうだったかを選んでください'; return; }
    const f = fp();
    const rec = {
      pose: F.cur.pose, yaw: F.cur.yaw, pitch: F.cur.pitch, lens: F.cur.lens,
      level: f.level, show: f.show, model: f.model, sec: Number(f.sec), score: F.score, tags: Figure.cleanTags(F.tags),
    };
    F.results.push(rec);
    if (IN_TAURI) TAURI.event.emitTo('main', 'figure:record', rec).catch(() => {});
    F.idx++;
    if (F.idx >= Number(f.count)) finish();
    else next();
  }

  function finish() {
    F.phase = 'idle';
    beep(true);
    const s = Figure.summary(F.results);
    const cnt = (v) => F.results.filter((r) => r.score === v).length;
    const tips = s.tags.slice(0, 2).map((t) => `<li><b>${esc(t.label)}</b>（${t.n}回）：${esc(t.tip)}</li>`).join('');
    $('#f-done').innerHTML = `<div>おつかれさま</div><b>${s.n}ポーズ</b>
      <div class="muted">合っていた ${cnt(2)} ／ 少しずれた ${cnt(1)} ／ 大きくずれた ${cnt(0)}</div>
      ${tips ? `<ul class="d-sum">${tips}</ul>` : ''}
      <div><button class="primary" id="f-again">もう一度</button> <button id="f-close-done">閉じる</button></div>`;
    $('#f-done').hidden = false;
    restoreFree();
    render();
  }

  function stop() {
    if (F.phase === 'idle') return;
    F.phase = 'idle';
    if (F.results.length) toast(`人体ドリルをやめました（${F.results.length}ポーズを記録）`);
    restoreFree();
    render();
  }

  /** ドリルが終わったら、自由に見るときの設定に戻す（ポーズと角度はドリルの最後のまま） */
  function restoreFree() {
    if (!ready()) return;
    const G3 = window.Figure3D;
    G3.setVisible(true);
    G3.setInteractive(true);
    G3.setStructure(!!fp().structure);
    const v = G3.view();
    Object.assign(fp(), { yaw: v.yaw, pitch: v.pitch, lens: v.lens, light: v.light });
    if (F.cur) fp().pose = F.cur.pose;
    savePrefs();
    fill();
  }

  // ---------- 操作 ----------
  const set = (k, v) => { fp()[k] = v; savePrefs(); };
  $('#f-model').addEventListener('change', (e) => { set('model', e.target.value); sync(); });
  $('#f-pose').addEventListener('change', (e) => { set('pose', e.target.value); if (ready()) window.Figure3D.setPose(e.target.value); renderInfo(); });
  $('#f-look').addEventListener('change', (e) => { set('look', e.target.value); if (ready()) window.Figure3D.setLook(e.target.value); });
  $('#f-lens').addEventListener('change', (e) => { set('lens', Number(e.target.value)); if (ready()) window.Figure3D.setView({ lens: Number(e.target.value) }); renderInfo(); });
  $('#f-structure').addEventListener('change', (e) => { set('structure', e.target.checked); if (ready() && F.phase === 'idle') window.Figure3D.setStructure(e.target.checked); });
  $('#f-random').addEventListener('click', () => {
    if (!ready()) return;
    const pose = Figure.pickPose(Math.random, window.Figure3D.pose);
    const v = Figure.randomView(fp().level);
    window.Figure3D.setPose(pose, { jitter: 0.6 });
    window.Figure3D.setView({ ...v, zoom: 1 });
    Object.assign(fp(), { pose, ...v });
    savePrefs();
    fill();
    renderInfo();
  });
  $('#f-front').addEventListener('click', () => {
    if (!ready()) return;
    window.Figure3D.setView({ yaw: 0, pitch: 0, zoom: 1, light: -40 });
    Object.assign(fp(), { yaw: 0, pitch: 0, light: -40 });
    savePrefs();
    renderInfo();
  });
  for (const [id, k, num] of [['#f-level', 'level'], ['#f-show', 'show'], ['#f-sec', 'sec', true], ['#f-count', 'count', true]]) {
    $(id).addEventListener('change', (e) => set(k, num ? Number(e.target.value) : e.target.value));
  }
  $('#f-start').addEventListener('click', start);
  $('#f-intro-close').addEventListener('click', () => { set('introSeen', true); render(); });
  $('#f-stop').addEventListener('click', stop);
  $('#f-drawn').addEventListener('click', toCheck);
  $('#f-next').addEventListener('click', record);
  $('#f-fold').addEventListener('click', () => { set('fold', !fp().fold); renderCheck(); });
  $('#f-scores').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-score]');
    if (!b) return;
    F.score = Number(b.dataset.score);
    renderCheck();
  });
  $('#f-tags').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tag]');
    if (!b) return;
    const t = b.dataset.tag;
    F.tags = F.tags.includes(t) ? F.tags.filter((x) => x !== t) : [...F.tags, t];
    renderCheck();
  });
  $('#f-done').addEventListener('click', (e) => {
    if (e.target.id === 'f-again') start();
    if (e.target.id === 'f-close-done') { $('#f-done').hidden = true; render(); }
  });

  // ドラッグで回したら、角度を覚えておく
  let saveT = null;
  function hook() {
    window.Figure3D.onChange((v) => {
      if (F.phase !== 'idle') return;
      Object.assign(fp(), v);
      clearTimeout(saveT);
      saveT = setTimeout(savePrefs, 300);
      renderInfo();
    });
    if (document.body.dataset.mode === 'figure') { window.Figure3D.setActive(true); sync(); }
    render();
  }
  if (ready()) hook();
  else window.addEventListener('figure3d-ready', hook, { once: true });

  fill();

  return {
    /** モードが替わった */
    onMode(mode) {
      const on = mode === 'figure';
      if (!on && F.phase !== 'idle') stop();
      if (ready()) {
        window.Figure3D.setActive(on);
        if (on) sync();
      }
      render();
    },
    render,
    stop,
    get phase() { return F.phase; },
  };
})();
