'use strict';
// お手本窓の「人体」モードの操作とドリル。3D の表示は figure3d.js（window.Figure3D）が受け持つ。
// reference.js の後に読み込み、そこの $・P・savePrefs・beep・setOverlay・setThrough・through などを使う。
// 読み込んだモデルの一覧・見方の設定（操作方法・画質）はメイン窓と共有する（figure-lib.js の FigureLib）。
// 記録はメイン窓が書く（1つ答え合わせするたびに 'figure:record' で送る）。

const FigureUI = (() => {
  const F = { phase: 'idle', idx: 0, cur: null, endsAt: 0, lookUntil: 0, score: null, tags: [], results: [], wasThrough: false };
  const ready = () => !!(window.Figure3D && window.Figure3D.ready);
  const fp = () => P.figure;

  // ---------- 自分で用意したモデル・ポーズ（一覧は FigureLib） ----------
  const L = FigureLib;
  const { findVpd, isCustom, specOf, errText } = L;
  let rtInfo = null; // レイトレーシングの進み具合

  function fill() {
    const f = fp();
    if (!L.hasModel(f.model)) f.model = 'study';
    $('#f-model').innerHTML = L.modelOptions();
    $('#f-pose').innerHTML = L.poseOptions();
    $('#f-quality').innerHTML = L.qualityOptions();
    $('#f-controls').innerHTML = L.controlsOptions();
    const st = L.settings();
    $('#f-quality').value = st.quality;
    $('#f-controls').value = st.controls;
    $('#f-level').innerHTML = Object.entries(Figure.LEVELS).map(([k, l]) => `<option value="${k}">${esc(l.label)}</option>`).join('');
    $('#f-kind').innerHTML = '<option value="all">すべてのポーズ</option>' + Figure.KINDS.map((k) => `<option value="${k.id}">${esc(k.label)}</option>`).join('');
    $('#f-show').innerHTML = Object.entries(Figure.SHOWS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('');
    $('#f-lens').innerHTML = L.lensOptions();
    $('#f-lightp').innerHTML = L.lightOptions();
    $('#f-lightp').value = Figure.lightPresetOf(f.light, L.settings().lightHeight);
    $('#f-model').value = f.model;
    $('#f-terms-btn').hidden = !isCustom(f.model);
    $('#f-pose').value = Figure.POSE[f.pose] || findVpd(f.pose) || L.findMyPose(f.pose) ? f.pose : 'stand';
    $('#f-look').value = f.look;
    $('#f-lens').value = String(f.lens);
    $('#f-structure').checked = !!f.structure;
    $('#f-level').value = f.level;
    $('#f-kind').value = Figure.KINDS.some((k) => k.id === f.kind) ? f.kind : 'all';
    $('#f-show').value = f.show;
    $('#f-sec').value = String(f.sec);
    $('#f-count').value = String(f.count);
  }

  /** 3D 側に、今の設定を渡す（ドリル中はドリルのお題を優先） */
  async function sync() {
    if (!ready()) return;
    const f = fp();
    const G3 = window.Figure3D;
    const st = L.settings();
    G3.setControls(st.controls);
    G3.setOutline(st.outline);
    G3.setQuality(st.quality);
    G3.setLook(f.look);
    if (F.phase === 'idle') {
      G3.setView({ yaw: f.yaw, pitch: f.pitch, lens: f.lens, light: f.light, lightHeight: st.lightHeight, zoom: 1 });
      G3.setStructure(!!f.structure);
      G3.setVisible(true);
      G3.setInteractive(true);
    }
    try {
      await G3.setModel(specOf(f.model));
      if (F.phase === 'idle') await applyChoiceOrStand();
    } catch (e) {
      toast(`モデルを読み込めませんでした：${errText(e)}`);
      if (isCustom(f.model)) {
        // 動かした・消したファイルなど。素体に戻す（一覧には残すので、ファイルを戻せばまた使える）
        f.model = 'study';
        savePrefs();
        fill();
        await G3.setModel('study').catch(() => {});
        if (F.phase === 'idle') await applyChoiceOrStand();
      }
    }
    renderInfo();
  }

  /** 選んであるポーズを当てる。VPD を使えないモデルなら、組み込みのポーズに戻す */
  async function applyChoiceOrStand() {
    const f = fp();
    const ok = await applyPoseChoice(f.pose, !!findVpd(f.pose));
    if (!ok && findVpd(f.pose)) {
      f.pose = window.Figure3D.pose || 'stand';
      savePrefs();
      fill();
    }
  }

  /** ポーズの選択（組み込みのポーズか、読み込んだ VPD）を当てる */
  async function applyPoseChoice(val, loud = true) {
    const G3 = window.Figure3D;
    const my = L.findMyPose(val);
    if (my) { G3.setBones(my.bones, val, my.props || []); return true; }
    const v = findVpd(val);
    if (!v) {
      const id = Figure.POSE[val] ? val : 'stand';
      if (G3.pose !== id || G3.vpdActive) G3.setPose(id);
      return true;
    }
    if (!G3.canVpd) {
      if (loud) toast('VPD のポーズは、PMX・PMD のモデルで使えます');
      G3.setPose(G3.pose || 'stand');
      return false;
    }
    try {
      const r = await G3.loadVpd(v.path);
      return r.ok;
    } catch (e) {
      if (loud) toast(`ポーズを読み込めませんでした：${errText(e)}`);
      return false;
    }
  }

  /** モデルを選んで読み込む。読めたら利用条件の確認を出す */
  async function addModel() {
    const path = await L.pickModelFile();
    if (!path) { fill(); return; }
    const f = fp();
    const prev = f.model;
    const isNew = !L.models().some((x) => x.path === path);
    let m;
    try { m = L.addModelPath(path); } catch (e) { toast(errText(e)); fill(); return; }
    f.model = m.key;
    savePrefs();
    fill();
    try {
      const info = await window.Figure3D.setModel(specOf(m.key));
      L.nameFromInfo(m.key, info);
      fill();
      await applyChoiceOrStand();
      showTerms(info, prev);
    } catch (e) {
      toast(`モデルを読み込めませんでした：${errText(e)}`);
      if (isNew) L.removeModel(m.key);
      f.model = prev;
      savePrefs();
      fill();
      sync();
    }
    renderInfo();
  }

  /** ポーズのファイル（VPD・VRMA）を選んで、自分のポーズとして読み込む */
  async function addVpd() {
    const paths = await L.pickPoseFiles();
    if (!paths.length) { fill(); return; }
    const r = await L.importPoseFiles(paths);
    if (r.poses.length) { fp().pose = Figure.MY + r.poses[0].key; savePrefs(); }
    fill();
    if (r.poses.length) await applyPoseChoice(fp().pose);
    toast(L.importSummary(r));
    renderInfo();
  }

  // ---------- 利用条件の確認 ----------
  let termsPrev = null;
  function showTerms(info, prev = null) {
    termsPrev = prev;
    $('#f-terms-body').innerHTML = L.termsHtml(info);
    $('#f-terms-cancel').hidden = !info || !isCustom(fp().model);
    $('#f-terms-ok').textContent = prev === null ? '閉じる' : '確かめた';
    $('#f-terms').hidden = false;
  }
  function closeTerms() { $('#f-terms').hidden = true; termsPrev = null; }
  function removeCurrent() {
    const f = fp();
    const key = f.model;
    if (!isCustom(key)) return closeTerms();
    L.removeModel(key);
    f.model = termsPrev && L.hasModel(termsPrev) ? termsPrev : 'study';
    if (findVpd(f.pose)) f.pose = 'stand';
    savePrefs();
    closeTerms();
    fill();
    sync();
    toast('一覧から外しました（ファイルはそのままです）');
  }

  function renderInfo() {
    const on = document.body.dataset.mode === 'figure';
    const el = $('#f-info');
    if (!on || !ready()) { el.hidden = true; return; }
    el.hidden = false;
    const v = window.Figure3D.view();
    if (F.phase === 'idle') {
      const help = Figure.controlsHelp(L.settings().controls).join('・');
      el.innerHTML = `<b>${esc(L.poseLabel(fp().pose, window.Figure3D))}</b>　${esc(Figure.describe(v))}${rtText()}<br><span class="muted">${esc(help)}</span>`;
    } else {
      el.innerHTML = `<b>${esc(Figure.describe(v))}</b>`;
    }
  }

  function rtText() {
    if (!rtInfo || rtInfo.quality !== 'rt') return '';
    if (rtInfo.rtLook) return '<br><span class="muted">レイトレーシングは「色つき」「粘土」のときに使えます</span>';
    return `<br><span class="muted">レイトレーシング ${rtInfo.samples >= rtInfo.max ? '仕上がり' : `${rtInfo.samples} / ${rtInfo.max}`}</span>`;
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
    for (const id of ['#f-level', '#f-kind', '#f-show', '#f-sec', '#f-count', '#f-model', '#f-pose', '#f-pose-list', '#f-lens', '#f-random', '#f-front']) $(id).disabled = !idle;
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
    const pose = Figure.pickPose(Math.random, F.cur && F.cur.pose, Figure.posesFor(f.level, f.kind));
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
      level: f.level, show: f.show, model: isCustom(f.model) ? 'custom' : f.model, sec: Number(f.sec), score: F.score, tags: Figure.cleanTags(F.tags),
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
  $('#f-model').addEventListener('change', (e) => {
    if (e.target.value === '__add') { addModel(); return; }
    closeTerms();
    set('model', e.target.value);
    fill();
    sync();
  });
  $('#f-pose-list').addEventListener('click', () => {
    if (F.phase !== 'idle') return;
    PoseGallery.open({
      current: fp().pose,
      onPick: (val) => { $('#f-pose').value = val; $('#f-pose').dispatchEvent(new Event('change')); },
      onChanged: (msg) => {
        fill();
        if (String(fp().pose).startsWith(Figure.MY) && !L.findMyPose(fp().pose)) { $('#f-pose').value = 'stand'; $('#f-pose').dispatchEvent(new Event('change')); }
        if (msg) toast(msg);
      },
    });
  });
  $('#f-pose').addEventListener('change', async (e) => {
    if (e.target.value === '__addvpd') { addVpd(); return; }
    const val = e.target.value;
    if (!ready()) { set('pose', val); return; }
    const ok = await applyPoseChoice(val);
    if (ok) set('pose', val);
    fill();
    renderInfo();
  });
  $('#f-terms-btn').addEventListener('click', () => { if (ready()) showTerms(window.Figure3D.info); });
  $('#f-terms-ok').addEventListener('click', closeTerms);
  $('#f-terms-cancel').addEventListener('click', removeCurrent);
  $('#f-look').addEventListener('change', (e) => { set('look', e.target.value); if (ready()) window.Figure3D.setLook(e.target.value); });
  $('#f-lens').addEventListener('change', (e) => { set('lens', Number(e.target.value)); if (ready()) window.Figure3D.setView({ lens: Number(e.target.value) }); renderInfo(); });
  $('#f-quality').addEventListener('change', (e) => { L.saveSettings({ quality: e.target.value }); if (ready()) window.Figure3D.setQuality(e.target.value); renderInfo(); });
  $('#f-controls').addEventListener('change', (e) => { L.saveSettings({ controls: e.target.value }); if (ready()) window.Figure3D.setControls(e.target.value); renderInfo(); });
  $('#f-structure').addEventListener('change', (e) => { set('structure', e.target.checked); if (ready() && F.phase === 'idle') window.Figure3D.setStructure(e.target.checked); });
  $('#f-lightp').addEventListener('change', (e) => {
    const l = Figure.LIGHTS.find((x) => x.id === e.target.value);
    if (!l) return;
    fp().light = l.light;
    savePrefs();
    L.saveSettings({ lightHeight: l.height });
    if (ready()) window.Figure3D.setView({ light: l.light, lightHeight: l.height });
    renderInfo();
  });
  $('#f-random').addEventListener('click', () => {
    if (!ready()) return;
    const pose = Figure.pickPose(Math.random, window.Figure3D.pose, Figure.posesFor(fp().level, fp().kind));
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
  for (const [id, k, num] of [['#f-level', 'level'], ['#f-kind', 'kind'], ['#f-show', 'show'], ['#f-sec', 'sec', true], ['#f-count', 'count', true]]) {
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
    window.Figure3D.onLight((l) => { L.saveSettings({ lightHeight: l.lightHeight }); fp().light = l.light; savePrefs(); });
    window.Figure3D.onRender((r) => {
      const was = rtInfo && rtInfo.samples;
      rtInfo = r;
      // 進み具合は 10 ごとに書き直す（毎回だと重い）
      if (r.samples === 0 || r.samples >= r.max || Math.floor(r.samples / 10) !== Math.floor((was || 0) / 10)) renderInfo();
    });
    window.Figure3D.onChange((v) => {
      if (F.phase !== 'idle') return;
      const { yaw, pitch, lens, light } = v;
      Object.assign(fp(), { yaw, pitch, lens, light });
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
  // メイン窓で一覧や設定を変えたら、こちらにも反映する
  L.onChange((what) => {
    fill();
    if (what === 'library') PoseGallery.refresh();
    // 見ている自分のポーズがメイン窓で上書きされたら、当て直す
    if (what === 'library' && ready() && F.phase === 'idle' && L.findMyPose(fp().pose)) applyPoseChoice(fp().pose, false);
    if (what === 'settings' && ready()) {
      const st = L.settings();
      window.Figure3D.setControls(st.controls);
      window.Figure3D.setQuality(st.quality);
      window.Figure3D.setOutline(st.outline);
    }
    renderInfo();
  });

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
    /** テスト用：設定を読み直して表示し直す */
    _reload() { fill(); return sync(); },
    get phase() { return F.phase; },
  };
})();
