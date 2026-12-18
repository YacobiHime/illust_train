'use strict';
// メイン窓の「3Dモデル」タブ：アプリの中で 3D モデルを見る。表示は figure3d.js（window.Model3D）。
// 読み込んだモデルの一覧・操作方法・画質はお手本窓と共有する（figure-lib.js の FigureLib）。
// このタブだけの設定（モデル・ポーズ・見せ方・角度など）は localStorage の別の場所に置く。
// main.js の後に読み込み、そこの $・esc・toast・Backend を使う。

const Model3DTab = (() => {
  const KEY = 'oekaki-m3d-prefs';
  const L = FigureLib;
  const D = { model: 'study', pose: 'stand', look: 'color', lens: 50, structure: false, yaw: 25, pitch: 8, light: -40 };
  let P = { ...D };
  try { P = { ...D, ...(JSON.parse(localStorage.getItem(KEY) || '{}') || {}) }; } catch (_) { /* 壊れていたら初めから */ }
  let saveT = null;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (_) { /* 容量不足など */ } }, 200); };
  const G = () => window.Model3D;
  const ready = () => !!(window.Model3D && window.Model3D.ready);
  let shown = false, started = false, rtInfo = null, termsPrev = null;

  function fill() {
    if (!L.hasModel(P.model)) P.model = 'study';
    const st = L.settings();
    $('#m3d-model').innerHTML = L.modelOptions();
    $('#m3d-pose').innerHTML = L.poseOptions();
    $('#m3d-lens').innerHTML = L.lensOptions();
    $('#m3d-quality').innerHTML = L.qualityOptions();
    $('#m3d-controls').innerHTML = L.controlsOptions();
    $('#m3d-lightp').innerHTML = L.lightOptions();
    $('#m3d-lightp').value = Figure.lightPresetOf(P.light, st.lightHeight);
    $('#m3d-model').value = P.model;
    $('#m3d-terms-btn').hidden = !L.isCustom(P.model);
    $('#m3d-pose').value = Figure.POSE[P.pose] || L.findVpd(P.pose) ? P.pose : 'stand';
    $('#m3d-look').value = P.look;
    $('#m3d-lens').value = String(P.lens);
    $('#m3d-quality').value = st.quality;
    $('#m3d-controls').value = st.controls;
    $('#m3d-structure').checked = !!P.structure;
    $('#m3d-outline').checked = !!st.outline;
    $('#m3d-light').value = String(P.light);
    $('#m3d-light-h').value = String(st.lightHeight);
  }

  function renderInfo() {
    if (!ready()) return;
    const v = G().view();
    const help = Figure.controlsHelp(L.settings().controls).join('・');
    let rt = '';
    if (rtInfo && rtInfo.quality === 'rt') {
      rt = rtInfo.rtLook ? '<br><span class="muted">レイトレーシングは「色つき」「粘土」のときに使えます</span>'
        : `<br><span class="muted">レイトレーシング ${rtInfo.samples >= rtInfo.max ? '仕上がり（動かすと計算し直します）' : `${rtInfo.samples} / ${rtInfo.max}（止めて見ると少しずつきれいになります）`}</span>`;
    }
    $('#m3d-info').innerHTML = `<b>${esc(L.poseLabel(P.pose, G()))}</b>　${esc(Figure.describe(v))}${rt}<br><span class="muted">${esc(help)}</span>`;
  }

  /** 選んであるポーズを当てる（VPD を使えないモデルなら、組み込みのポーズに戻す） */
  async function applyPose(val, loud = true) {
    const v = L.findVpd(val);
    if (!v) {
      const id = Figure.POSE[val] ? val : 'stand';
      if (G().pose !== id || G().vpdActive) G().setPose(id);
      return true;
    }
    if (!G().canVpd) {
      if (loud) toast('VPD のポーズは、PMX・PMD のモデルで使えます');
      G().setPose(G().pose || 'stand');
      return false;
    }
    try {
      return (await G().loadVpd(v.path)).ok;
    } catch (e) {
      if (loud) toast(`ポーズを読み込めませんでした：${L.errText(e)}`);
      return false;
    }
  }
  async function applyPoseOrStand() {
    const ok = await applyPose(P.pose, !!L.findVpd(P.pose));
    if (!ok && L.findVpd(P.pose)) { P.pose = G().pose || 'stand'; save(); fill(); }
  }

  function applySettings() {
    const st = L.settings();
    G().setControls(st.controls);
    G().setOutline(st.outline);
    G().setQuality(st.quality);
    G().setView({ lightHeight: st.lightHeight });
  }

  async function sync(first = false) {
    if (!ready()) return;
    applySettings();
    G().setLook(P.look);
    G().setStructure(!!P.structure);
    if (first) G().setView({ yaw: P.yaw, pitch: P.pitch, lens: P.lens, light: P.light, zoom: 1 });
    try {
      await G().setModel(L.specOf(P.model));
      await applyPoseOrStand();
    } catch (e) {
      toast(`モデルを読み込めませんでした：${L.errText(e)}`);
      if (L.isCustom(P.model)) {
        P.model = 'study';
        save();
        fill();
        await G().setModel('study').catch(() => {});
        await applyPoseOrStand();
      }
    }
    renderInfo();
  }

  async function addModel() {
    const path = await L.pickModelFile();
    if (!path) { fill(); return; }
    const prev = P.model;
    const isNew = !L.models().some((x) => x.path === path);
    let m;
    try { m = L.addModelPath(path); } catch (e) { toast(L.errText(e)); fill(); return; }
    P.model = m.key;
    save();
    fill();
    try {
      const info = await G().setModel(L.specOf(m.key));
      L.nameFromInfo(m.key, info);
      fill();
      await applyPoseOrStand();
      showTerms(info, prev);
    } catch (e) {
      toast(`モデルを読み込めませんでした：${L.errText(e)}`);
      if (isNew) L.removeModel(m.key);
      P.model = prev;
      save();
      fill();
      sync();
    }
    renderInfo();
  }

  async function addVpd() {
    const path = await L.pickVpdFile();
    if (!path) { fill(); return; }
    const v = L.addVpdPath(path);
    P.pose = 'vpd:' + v.key;
    save();
    fill();
    await applyPose(P.pose);
    renderInfo();
  }

  function showTerms(info, prev = null) {
    termsPrev = prev;
    $('#m3d-terms-body').innerHTML = L.termsHtml(info);
    $('#m3d-terms-cancel').hidden = !info || !L.isCustom(P.model);
    $('#m3d-terms-ok').textContent = prev === null ? '閉じる' : '確かめた';
    $('#m3d-terms').hidden = false;
  }
  const closeTerms = () => { $('#m3d-terms').hidden = true; termsPrev = null; };
  function removeCurrent() {
    if (!L.isCustom(P.model)) { closeTerms(); return; }
    L.removeModel(P.model);
    P.model = termsPrev && L.hasModel(termsPrev) ? termsPrev : 'study';
    if (L.findVpd(P.pose)) P.pose = 'stand';
    save();
    closeTerms();
    fill();
    sync();
    toast('一覧から外しました（ファイルはそのままです）');
  }

  // ---------- 操作 ----------
  $('#m3d-model').addEventListener('change', (e) => {
    if (e.target.value === '__add') { addModel(); return; }
    closeTerms();
    P.model = e.target.value;
    save();
    fill();
    sync();
  });
  $('#m3d-pose').addEventListener('change', async (e) => {
    if (e.target.value === '__addvpd') { addVpd(); return; }
    const val = e.target.value;
    if (ready() && await applyPose(val)) { P.pose = val; save(); }
    fill();
    renderInfo();
  });
  $('#m3d-look').addEventListener('change', (e) => { P.look = e.target.value; save(); if (ready()) G().setLook(P.look); renderInfo(); });
  $('#m3d-lens').addEventListener('change', (e) => { P.lens = Number(e.target.value); save(); if (ready()) G().setView({ lens: P.lens }); renderInfo(); });
  $('#m3d-quality').addEventListener('change', (e) => { L.saveSettings({ quality: e.target.value }); if (ready()) G().setQuality(e.target.value); renderInfo(); });
  $('#m3d-controls').addEventListener('change', (e) => { L.saveSettings({ controls: e.target.value }); if (ready()) G().setControls(e.target.value); renderInfo(); });
  $('#m3d-structure').addEventListener('change', (e) => { P.structure = e.target.checked; save(); if (ready()) G().setStructure(P.structure); });
  $('#m3d-outline').addEventListener('change', (e) => { L.saveSettings({ outline: e.target.checked }); if (ready()) G().setOutline(e.target.checked); });
  $('#m3d-lightp').addEventListener('change', (e) => {
    const l = Figure.LIGHTS.find((x) => x.id === e.target.value);
    if (!l) return;
    P.light = l.light;
    save();
    L.saveSettings({ lightHeight: l.height });
    if (ready()) G().setView({ light: l.light, lightHeight: l.height });
    fill();
  });
  $('#m3d-light').addEventListener('change', () => fill());
  $('#m3d-light-h').addEventListener('change', () => fill());
  $('#m3d-light').addEventListener('input', (e) => { P.light = Number(e.target.value); save(); if (ready()) G().setView({ light: P.light }); });
  $('#m3d-light-h').addEventListener('input', (e) => { L.saveSettings({ lightHeight: Number(e.target.value) }); if (ready()) G().setView({ lightHeight: Number(e.target.value) }); });
  $('#m3d-random').addEventListener('click', () => {
    if (!ready()) return;
    const pose = Figure.pickPose(Math.random, G().pose);
    const v = Figure.randomView('normal');
    G().setPose(pose, { jitter: 0.6 });
    G().setView({ ...v, zoom: 1 });
    Object.assign(P, { pose, yaw: v.yaw, pitch: v.pitch, lens: v.lens, light: v.light });
    save();
    fill();
    renderInfo();
  });
  $('#m3d-front').addEventListener('click', () => {
    if (!ready()) return;
    G().setView({ yaw: 0, pitch: 0, zoom: 1, light: -40 });
    Object.assign(P, { yaw: 0, pitch: 0, light: -40 });
    save();
    fill();
    renderInfo();
  });
  $('#m3d-frame').addEventListener('click', () => { if (ready()) { G().frameAll(); renderInfo(); } });
  $('#m3d-open-ref').addEventListener('click', () => {
    Backend.openReference({ mode: 'figure' }).catch((e) => toast('お手本窓を開けませんでした：' + e));
  });
  $('#m3d-terms-btn').addEventListener('click', () => { if (ready()) showTerms(G().info); });
  $('#m3d-terms-ok').addEventListener('click', closeTerms);
  $('#m3d-terms-cancel').addEventListener('click', removeCurrent);

  function hook() {
    G().onChange((v) => {
      Object.assign(P, { yaw: v.yaw, pitch: v.pitch, lens: v.lens, light: v.light });
      save();
      renderInfo();
    });
    G().onLight((l) => { P.light = l.light; save(); L.saveSettings({ lightHeight: l.lightHeight }); fill(); });
    G().onRender((r) => {
      const was = rtInfo ? rtInfo.samples : 0;
      rtInfo = r;
      if (r.samples === 0 || r.samples >= r.max || Math.floor(r.samples / 10) !== Math.floor(was / 10)) renderInfo();
    });
    if (shown) start();
  }
  /** 初めてタブを開いたときに読み込む（開かなければ 3D の準備もしない） */
  function start() {
    G().setActive(true);
    if (!started) { started = true; sync(true); } else renderInfo();
  }
  if (ready()) hook();
  else window.addEventListener('model3d-ready', hook, { once: true });

  // お手本窓で一覧や設定を変えたら、こちらにも反映する
  L.onChange((what) => {
    fill();
    if (what === 'settings' && ready()) applySettings();
    renderInfo();
  });

  fill();

  return {
    /** タブが替わった */
    onTab(name) {
      shown = name === 'model3d';
      if (!ready()) return;
      if (shown) start();
      else G().setActive(false);
    },
    /** テスト用 */
    _reload() { fill(); return sync(); },
    get prefs() { return { ...P }; },
  };
})();
