'use strict';
// メイン窓の「3Dモデル」タブ：アプリの中で 3D モデルを見る。表示は figure3d.js（window.Model3D）。
// 読み込んだモデルの一覧・操作方法・画質はお手本窓と共有する（figure-lib.js の FigureLib）。
// このタブだけの設定（モデル・ポーズ・見せ方・角度など）は localStorage の別の場所に置く。
// main.js の後に読み込み、そこの $・esc・toast・Backend を使う。

const Model3DTab = (() => {
  const KEY = 'oekaki-m3d-prefs';
  const L = FigureLib;
  const D = { model: 'study', pose: 'stand', look: 'color', lens: 50, structure: false, yaw: 25, pitch: 8, light: -40, ik: true };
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
    $('#m3d-pose').value = Figure.POSE[P.pose] || L.findVpd(P.pose) || L.findMyPose(P.pose) ? P.pose : 'stand';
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
    const my = L.findMyPose(val);
    if (my) { G().setBones(my.bones, val, my.props || []); return true; }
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
      // 作っている途中の形は、モデルを替えてもそのまま（figure3d が前の角度を当て直す）
      if (!(editing() && G().pose === 'edit')) await applyPoseOrStand();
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

  /** ポーズのファイル（VPD・VRMA）を選んで、自分のポーズ・手の形として読み込む */
  async function addVpd() {
    const paths = await L.pickPoseFiles();
    if (!paths.length) { fill(); return; }
    const r = await L.importPoseFiles(paths);
    if (r.poses.length) { P.pose = Figure.MY + r.poses[0].key; save(); }
    fill();
    fillHands();
    if (r.poses.length && ready()) { await applyPose(P.pose); if (editing()) startEditing(); }
    toast(L.importSummary(r));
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
  // ---------- ポーズを絵で選ぶ ----------
  /** 見ているポーズや直しているポーズが消されたら、立つ形に戻す */
  function afterLibraryChange() {
    fill();
    if (editKey && !L.myPoses().some((p) => p.key === editKey)) { editKey = null; if (editing()) renderEdit(); }
    if (String(P.pose).startsWith(Figure.MY) && !L.findMyPose(P.pose) && !editing()) {
      $('#m3d-pose').value = 'stand';
      $('#m3d-pose').dispatchEvent(new Event('change'));
    }
  }
  $('#m3d-pose-list').addEventListener('click', () => {
    PoseGallery.open({
      current: ready() ? G().pose === 'edit' ? 'edit' : P.pose : P.pose,
      onPick: (val) => { $('#m3d-pose').value = val; $('#m3d-pose').dispatchEvent(new Event('change')); },
      onChanged: (msg) => { afterLibraryChange(); if (msg) toast(msg); },
    });
  });

  $('#m3d-pose').addEventListener('change', async (e) => {
    if (e.target.value === '__addvpd') { addVpd(); return; }
    const val = e.target.value;
    if (ready() && await applyPose(val)) { P.pose = val; save(); if (editing()) startEditing(); }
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
    if (editing()) startEditing();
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

  // ---------- ポーズを作る ----------
  // 作るのは figure3d.js（関節の印・ドラッグ・元に戻す）。ここはつまみ・保存・名前
  let editKey = null, unsaved = false, delArmed = false;
  const editing = () => ready() && G().editing;
  const AXES = ['x', 'y', 'z'];
  $('#m3d-axes').innerHTML = AXES.map((a) => `<label class="m3d-axis"><span id="m3d-ax-${a}-l"></span><input type="range" id="m3d-ax-${a}" min="-180" max="180" step="1"><output id="m3d-ax-${a}-v"></output></label>`).join('');

  const SIDES = ['left', 'right'];
  const fillHands = () => SIDES.forEach((s) => { $(`#m3d-hand-${s}`).innerHTML = L.handOptions(); });
  fillHands();
  $('#m3d-ik').checked = P.ik !== false;

  /** 編集を始める（今のポーズが自分のポーズなら、それを直す） */
  function startEditing() {
    const my = L.findMyPose(P.pose);
    editKey = my ? my.key : null;
    $('#m3d-pose-name').value = my ? my.name : '';
    unsaved = false;
    G().setIk(P.ik !== false);
    G().setEditing(true);
    fillJoints();
    renderEdit();
    $('#m3d-edit').hidden = false;
    $('#m3d-edit-btn').classList.add('primary');
  }
  function stopEditing() {
    if (ready()) G().setEditing(false);
    $('#m3d-edit').hidden = true;
    $('#m3d-edit-btn').classList.remove('primary');
    if (unsaved) toast('保存していない形は、ポーズを選び直すと消えます');
    renderInfo();
  }
  function fillJoints() {
    const js = G().joints;
    $('#m3d-joint').innerHTML = '<option value="">関節を選ぶ（印をクリック）</option>' + js.map((n) => `<option value="${n}">${esc(Figure.jointInfo(n).label)}</option>`).join('');
  }
  /** つまみ・ボタンを、選んでいる関節と今の角度に合わせる */
  function renderEdit() {
    if (!ready()) return;
    const sel = G().selected;
    const info = sel ? Figure.jointInfo(sel) : null;
    const rot = (sel && G().bones[sel]) || [0, 0, 0];
    if ($('#m3d-joint').options.length !== G().joints.length + 1) fillJoints();
    $('#m3d-joint').value = sel;
    $('#m3d-axes').classList.toggle('off', !sel);
    AXES.forEach((a, i) => {
      const inp = $(`#m3d-ax-${a}`);
      inp.disabled = !sel;
      if (document.activeElement !== inp) inp.value = String(Math.round(rot[i]));
      $(`#m3d-ax-${a}-v`).textContent = `${Math.round(rot[i])}°`;
      $(`#m3d-ax-${a}-l`).textContent = info ? info.axes[i] : ['前後', '左右', '横'][i];
    });
    for (const id of ['#m3d-twist-l', '#m3d-twist-r', '#m3d-joint-reset']) $(id).disabled = !sel;
    $('#m3d-mirror').disabled = !/^(left|right)/.test(sel);
    const b = G().bones;
    const fingers = G().hasFingers;
    SIDES.forEach((s) => {
      const sel = $(`#m3d-hand-${s}`);
      sel.disabled = !fingers;
      sel.title = fingers ? '' : 'このモデルには指の骨がありません';
      if (document.activeElement !== sel) sel.value = fingers ? L.handShapeOf(b, s) : '';
    });
    $('#m3d-pose-saveas').hidden = !editKey;
    $('#m3d-pose-del').hidden = !editKey;
    $('#m3d-pose-save').textContent = editKey ? '上書き保存' : '保存';
    if (!delArmed) $('#m3d-pose-del').textContent = '消す';
  }
  const changed = () => { unsaved = true; };

  $('#m3d-edit-btn').addEventListener('click', () => {
    if (!ready() || !G().info) return;
    if (editing()) stopEditing();
    else startEditing();
  });
  $('#m3d-edit-close').addEventListener('click', stopEditing);
  $('#m3d-joint').addEventListener('change', (e) => G().select(e.target.value));
  AXES.forEach((a) => {
    const inp = $(`#m3d-ax-${a}`);
    inp.addEventListener('pointerdown', () => G().checkpoint());
    inp.addEventListener('keydown', (e) => { if (!e.repeat) G().checkpoint(); });
    inp.addEventListener('input', () => {
      const sel = G().selected;
      if (!sel) return;
      G().setBone(sel, AXES.map((b) => Number($(`#m3d-ax-${b}`).value)));
      changed();
    });
  });
  $('#m3d-twist-l').addEventListener('click', () => { G().twist(G().selected, 10); changed(); });
  $('#m3d-twist-r').addEventListener('click', () => { G().twist(G().selected, -10); changed(); });
  $('#m3d-joint-reset').addEventListener('click', () => { G().checkpoint(); G().setBone(G().selected, [0, 0, 0]); changed(); });
  /** 形をまとめて替える（元に戻せるように、先に今の形を覚える）。props（小物）を省くと、今の小物のまま */
  const replaceBones = (bones, props) => { G().checkpoint(); G().setBones(bones, 'edit', props); changed(); };
  $('#m3d-mirror').addEventListener('click', () => {
    const side = (/^(left|right)/.exec(G().selected) || [])[1];
    if (side) replaceBones(Figure.mirrorSide(G().bones, side));
  });
  SIDES.forEach((s) => {
    $(`#m3d-hand-${s}`).addEventListener('change', (e) => {
      const hb = e.target.value && L.handBones(e.target.value, s);
      if (!hb) return;
      replaceBones(Figure.cleanBones({ ...G().bones, ...hb }));
      e.target.blur();
    });
  });
  $('#m3d-ik').addEventListener('change', (e) => { P.ik = e.target.checked; save(); G().setIk(P.ik); });
  $('#m3d-flip').addEventListener('click', () => replaceBones(Figure.mirrorAll(G().bones), Figure.mirrorProps(G().props)));
  $('#m3d-from-stand').addEventListener('click', () => replaceBones(Figure.boneRotations(Figure.POSE.stand), []));
  $('#m3d-from-t').addEventListener('click', () => replaceBones({}, []));
  $('#m3d-undo').addEventListener('click', () => { G().undo(); changed(); });
  document.addEventListener('keydown', (e) => {
    if (!editing() || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
    if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type === 'text') return;
    e.preventDefault();
    G().undo();
  });

  function savePose(asNew) {
    const name = $('#m3d-pose-name').value.trim();
    if (!name) { toast('ポーズの名前を入れてください'); $('#m3d-pose-name').focus(); return; }
    let p;
    try { p = L.saveMyPose(name, G().bones, asNew ? null : editKey, G().props); } catch (e) { toast(L.errText(e)); return; }
    editKey = p.key;
    unsaved = false;
    P.pose = Figure.MY + p.key;
    save();
    G().setBones(p.bones, P.pose);
    fill();
    renderEdit();
    renderInfo();
    toast(`「${p.name}」を保存しました。ポーズの一覧（お手本窓も）から選べます`);
  }
  $('#m3d-pose-save').addEventListener('click', () => savePose(false));
  $('#m3d-pose-saveas').addEventListener('click', () => savePose(true));
  $('#m3d-pose-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); savePose(false); } });
  $('#m3d-pose-del').addEventListener('click', () => {
    if (!editKey) return;
    if (!delArmed) {
      delArmed = true;
      $('#m3d-pose-del').textContent = '本当に消す';
      setTimeout(() => { delArmed = false; renderEdit(); }, 3000);
      return;
    }
    delArmed = false;
    const my = L.findMyPose(Figure.MY + editKey);
    L.removeMyPose(editKey);
    editKey = null;
    unsaved = true; // 形は残っているが、保存したものは無くなった
    if (P.pose.startsWith(Figure.MY)) { P.pose = 'stand'; save(); }
    G().setBones(G().bones, 'edit');
    fill();
    renderEdit();
    renderInfo();
    toast(`「${my ? my.name : 'ポーズ'}」を消しました（今の形は残っています）`);
  });

  function hook() {
    G().onEdit((st) => {
      if (!editing()) return;
      if (G().pose === 'edit') unsaved = true;
      renderEdit();
      if (!st.live) renderInfo();
    });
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
    if (what === 'library') { fillHands(); PoseGallery.refresh(); }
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
