'use strict';
// 3D モデルまわりで、お手本窓（figure-ui.js）とメイン窓の「3Dモデル」タブ（model3d-tab.js）が共有するもの：
//   ・自分で読み込んだモデル・VPD の一覧（ファイルの場所だけを覚える。ファイルは読むだけで、コピーも書き換えもしない）
//   ・自分で作ったポーズ（関節の角度だけ。どのモデルにも当てられる）。VPD・VRMA のファイルから読み込んだポーズもここに入る
//   ・読み込んだ手の形（指の角度だけ。左手で覚える）
//   ・見方の設定（操作方法・画質・光の高さ・輪郭線）
//   ・利用条件の表示
// どちらも localStorage に置く（同じ源なので2つの窓で共有できる。片方で変えると storage イベントでもう片方に届く）。
// figure.js（Figure）・pose-import.js（PoseImport）の後に読み込む。

const FigureLib = (() => {
  const LIB_KEY = 'oekaki-3d-library';
  const SET_KEY = 'oekaki-3d-settings';
  const OLD_KEY = 'oekaki-ref-prefs'; // 前はお手本窓の設定の中（P.figure.models / vpds）に置いていた
  const BUNDLED = { study: '素体', uniform: '制服' };
  const MAX_FILES = 40;
  const MAX_POSES = 200;
  const MAX_HANDS = 100;
  const KINDS = ['vrm', 'pmx', 'pmd'];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const errText = (e) => (e && e.message ? e.message : String(e));
  const newKey = () => Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  const baseName = (p) => String(p).replace(/^.*[\\/]/, '').replace(/\.\w+$/, '');

  function cleanModels(list) {
    if (!Array.isArray(list)) return [];
    return list.filter((m) => m && typeof m.key === 'string' && typeof m.path === 'string' && KINDS.includes(m.kind))
      .map((m) => ({ key: m.key, name: String(m.name || baseName(m.path)).slice(0, 120), path: m.path, kind: m.kind }))
      .slice(-MAX_FILES);
  }
  function cleanVpds(list) {
    if (!Array.isArray(list)) return [];
    return list.filter((v) => v && typeof v.key === 'string' && typeof v.path === 'string')
      .map((v) => ({ key: v.key, name: String(v.name || baseName(v.path)).slice(0, 120), path: v.path }))
      .slice(-MAX_FILES);
  }

  function cleanPoses(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list.map(Figure.cleanUserPose).filter((p) => p && !seen.has(p.key) && seen.add(p.key)).slice(-MAX_POSES);
  }

  function cleanHands(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list.map((h) => {
      const p = Figure.cleanUserPose(h);
      if (!p) return null;
      const bones = {};
      for (const [n, r] of Object.entries(p.bones)) if (n.startsWith('left') && Figure.FINGER_BONES.includes(n)) bones[n] = r;
      return { key: p.key, name: p.name, bones };
    }).filter((h) => h && !seen.has(h.key) && seen.add(h.key)).slice(-MAX_HANDS);
  }

  function read(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { return null; }
  }
  function write(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (_) { /* 容量不足など */ }
  }

  /** 一覧を読む（初めてなら、前の場所から移す） */
  function lib() {
    let l = read(LIB_KEY);
    if (!l) {
      const old = read(OLD_KEY);
      const f = (old && old.figure) || {};
      l = { models: cleanModels(f.models), vpds: cleanVpds(f.vpds), poses: [], hands: [] };
      write(LIB_KEY, l);
    }
    return { models: cleanModels(l.models), vpds: cleanVpds(l.vpds), poses: cleanPoses(l.poses), hands: cleanHands(l.hands) };
  }
  const saveLib = (l) => write(LIB_KEY, { models: cleanModels(l.models), vpds: cleanVpds(l.vpds), poses: cleanPoses(l.poses), hands: cleanHands(l.hands) });

  const models = () => lib().models;
  const vpds = () => lib().vpds;
  const findModel = (key) => models().find((m) => m.key === key) || null;
  const findVpd = (val) => (String(val).startsWith('vpd:') ? vpds().find((v) => 'vpd:' + v.key === val) || null : null);
  const myPoses = () => lib().poses;
  /** 'my:' + key の自分のポーズ（無ければ null） */
  const findMyPose = (val) => (String(val).startsWith(Figure.MY) ? myPoses().find((p) => Figure.MY + p.key === val) || null : null);
  /** ポーズを保存する。key を渡すとそのポーズを上書きする。props は小物（椅子・本など）。保存したもの（整えた形）を返す */
  function saveMyPose(name, bones, key = null, props = []) {
    const l = lib();
    const i = key ? l.poses.findIndex((p) => p.key === key) : -1;
    const p = Figure.cleanUserPose({ key: i >= 0 ? key : newKey(), name, bones, props });
    if (!p) throw new Error('ポーズの名前を入れてください');
    if (i < 0 && l.poses.length >= MAX_POSES) throw new Error(`保存できるポーズは ${MAX_POSES} こまでです。使わないものを消してください`);
    if (i >= 0) l.poses[i] = p;
    else l.poses.push(p);
    saveLib(l);
    return p;
  }
  function removeMyPose(key) {
    const l = lib();
    l.poses = l.poses.filter((p) => p.key !== key);
    saveLib(l);
  }

  /** 自分のポーズの名前を変える */
  function renameMyPose(key, name) {
    const l = lib();
    const p = l.poses.find((x) => x.key === key);
    const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!p || !n || p.name === n) return false;
    p.name = n;
    saveLib(l);
    return true;
  }
  /** 自分のポーズをまとめて消す。消した数を返す */
  function removeMyPoses(keys) {
    const ks = new Set(keys);
    const l = lib();
    const before = l.poses.length;
    l.poses = l.poses.filter((p) => !ks.has(p.key));
    saveLib(l);
    return before - l.poses.length;
  }
  /**
   * ポーズの一覧（絵で選ぶ画面用）。{ value, name, group: 'builtin' | 'my' | 'vpd', kind（組み込みの種類）, bones（VPD は null）, props（小物）, air（宙に浮く高さ）, tip }
   */
  function poseEntries() {
    return [
      ...Figure.POSES.map((p) => { const s = Figure.poseShape(p); return { value: p.id, name: p.label, group: 'builtin', kind: p.kind, bones: s.bones, props: s.props, air: p.air || 0, tip: p.tip || '' }; }),
      ...myPoses().map((p) => ({ value: Figure.MY + p.key, key: p.key, name: p.name, group: 'my', bones: p.bones, props: p.props || [], tip: '' })),
      ...vpds().map((v) => ({ value: 'vpd:' + v.key, name: v.name, group: 'vpd', bones: null, tip: 'PMX・PMD のモデルだけで使える VPD' })),
    ];
  }

  // ---------- 読み込んだ手の形 ----------
  const myHands = () => lib().hands;
  /** 手の形を覚える（同じ名前があれば上書き）。bones は左手の指 */
  function saveMyHand(name, bones) {
    const l = lib();
    const old = l.hands.find((h) => h.name === name);
    const h = cleanHands([{ key: old ? old.key : newKey(), name, bones }])[0];
    if (!h) return null;
    if (old) Object.assign(old, h);
    else {
      if (l.hands.length >= MAX_HANDS) throw new Error(`覚えられる手の形は ${MAX_HANDS} こまでです`);
      l.hands.push(h);
    }
    saveLib(l);
    return h;
  }
  function removeMyHand(key) {
    const l = lib();
    l.hands = l.hands.filter((h) => h.key !== key);
    saveLib(l);
  }
  /** 手の形（組み込みの id か 'my:' + key）の、片手の指の骨 → [x,y,z]（動かさない骨も [0,0,0] で入れる） */
  function handBones(val, side) {
    if (Figure.HAND[val]) return Figure.handBones(val, side);
    const h = String(val).startsWith(Figure.MY) ? myHands().find((x) => Figure.MY + x.key === val) : null;
    if (!h) return null;
    const out = {};
    for (const n of Figure.FINGER_BONES) {
      if (!n.startsWith('left')) continue;
      const r = h.bones[n] || [0, 0, 0];
      out[side + n.slice(4)] = side === 'left' ? r.slice() : [r[0], -r[1], -r[2]];
    }
    return out;
  }
  /** ポーズの片手が、どの手の形か（組み込み・読み込んだもの。どれでもなければ ''） */
  function handShapeOf(bones, side) {
    const id = Figure.handShapeOf(bones, side);
    if (id) return id;
    const b = bones || {};
    for (const h of myHands()) {
      const val = Figure.MY + h.key;
      const want = handBones(val, side);
      if (Object.entries(want).every(([n, r]) => (b[n] || [0, 0, 0]).every((v, i) => Math.abs(v - r[i]) < 0.6))) return val;
    }
    return '';
  }
  const handOptions = () => '<option value="">（そのまま）</option>'
    + Figure.HANDS.map((h) => `<option value="${h.id}" title="${esc(h.tip)}">${esc(h.label)}</option>`).join('')
    + (myHands().length ? `<optgroup label="読み込んだ手の形">${myHands().map((h) => `<option value="${Figure.MY}${esc(h.key)}">${esc(h.name)}</option>`).join('')}</optgroup>` : '');

  // ---------- ポーズのファイル（VPD・VRMA）を読み込む ----------
  async function pickPoseFiles() {
    if (!dialog()) return [];
    const p = await dialog().open({ multiple: true, directory: false, title: 'ポーズのファイルを選ぶ（いくつでも）', filters: [{ name: 'ポーズ（VPD・VRMA）', extensions: ['vpd', 'vrma'] }] }).catch(() => null);
    return !p ? [] : Array.isArray(p) ? p : [p];
  }
  async function readFile(path) {
    const T = window.__TAURI__;
    const f = await T.core.invoke('allow_model', { path });
    if (f.kind !== 'vpd' && f.kind !== 'vrma') throw new Error('VPD・VRMA のファイルではありません');
    const res = await fetch(T.core.convertFileSrc(f.path));
    if (!res.ok) throw new Error(`ファイルを読めませんでした（${res.status}）`);
    return { kind: f.kind, buf: await res.arrayBuffer() };
  }
  function decodeText(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) { return new TextDecoder('shift_jis').decode(buf); }
  }
  /**
   * ファイルを読んで、自分のポーズ・手の形として覚える（同じ名前があれば上書き）。
   * 返すもの：{ poses: [保存したポーズ], hands: [覚えた手の形], errors: [{ name, message }] }
   */
  async function importPoseFiles(paths, read = readFile) {
    const out = { poses: [], hands: [], errors: [] };
    const handNames = new Set();
    for (const path of paths) {
      const file = baseName(path);
      try {
        const { kind, buf } = await read(path);
        if (kind === 'vrma') {
          const frame = PoseImport.pickFrame(PoseImport.parseVrma(buf));
          out.poses.push(saveByName(PoseImport.nameOf(path, 'body'), frame.bones));
          continue;
        }
        const pose = PoseImport.vpdToPose(PoseImport.parseVpd(decodeText(buf)));
        if (pose.kind === 'hand') {
          const name = PoseImport.nameOf(path, 'hand');
          if (handNames.has(name)) continue; // 左右のファイルがあるときは、先に読んだほう
          handNames.add(name);
          const side = pose.sides.includes('left') ? 'left' : 'right';
          const h = saveMyHand(name, PoseImport.leftHandOf(pose.bones, side));
          if (h) out.hands.push(h);
        } else {
          out.poses.push(saveByName(PoseImport.nameOf(path, 'body'), pose.bones));
        }
      } catch (e) {
        out.errors.push({ name: file, message: errText(e) });
      }
    }
    return out;
  }
  /** 読み込んだ結果を、ひとことで */
  function importSummary(r) {
    const parts = [];
    if (r.poses.length) parts.push(`ポーズ ${r.poses.length} こ`);
    if (r.hands.length) parts.push(`手の形 ${r.hands.length} こ`);
    let msg = parts.length ? `${parts.join('・')}を読み込みました。` : 'ポーズを読み込めませんでした。';
    if (r.hands.length) msg += '手の形は「ポーズを作る」の左手・右手から選べます。';
    if (r.errors.length) msg += `読めなかったファイル：${r.errors.slice(0, 3).map((e) => `${e.name}（${e.message}）`).join('、')}${r.errors.length > 3 ? ` ほか${r.errors.length - 3}こ` : ''}`;
    return msg;
  }
  function saveByName(name, bones) {
    const old = myPoses().find((p) => p.name === name);
    return saveMyPose(name, bones, old ? old.key : null);
  }
  const isCustom = (key) => !BUNDLED[key];
  const hasModel = (key) => !!(BUNDLED[key] || findModel(key));
  /** 3D 側に渡す形：同梱なら名前、読み込んだものなら { key, path } */
  const specOf = (key) => (BUNDLED[key] ? key : findModel(key) ? { key, path: findModel(key).path } : 'study');

  /** 選んだファイルを一覧に入れる（もうあれば、それを返す） */
  function addModelPath(path) {
    const l = lib();
    let m = l.models.find((x) => x.path === path);
    if (!m) {
      const kind = ((path.match(/\.(\w+)$/) || [])[1] || '').toLowerCase();
      if (!KINDS.includes(kind)) throw new Error('VRM・PMX・PMD のファイルを選んでください');
      m = { key: newKey(), name: baseName(path), path, kind };
      l.models.push(m);
      saveLib(l);
    }
    return m;
  }
  function renameModel(key, name) {
    if (!name) return;
    const l = lib();
    const m = l.models.find((x) => x.key === key);
    if (m && m.name !== name) { m.name = String(name).slice(0, 120); saveLib(l); }
  }
  function removeModel(key) {
    const l = lib();
    l.models = l.models.filter((m) => m.key !== key);
    saveLib(l);
  }
  function addVpdPath(path) {
    const l = lib();
    let v = l.vpds.find((x) => x.path === path);
    if (!v) {
      v = { key: newKey(), name: baseName(path), path };
      l.vpds.push(v);
      saveLib(l);
    }
    return v;
  }

  const dialog = () => window.__TAURI__ && window.__TAURI__.dialog;
  async function pickModelFile() {
    if (!dialog()) return null;
    const p = await dialog().open({ multiple: false, directory: false, title: '3Dモデルを選ぶ', filters: [{ name: '3Dモデル（VRM・PMX・PMD）', extensions: KINDS }] }).catch(() => null);
    return p && !Array.isArray(p) ? p : null;
  }
  async function pickVpdFile() {
    if (!dialog()) return null;
    const p = await dialog().open({ multiple: false, directory: false, title: 'ポーズ（VPD）を選ぶ', filters: [{ name: 'MMD のポーズ（VPD）', extensions: ['vpd'] }] }).catch(() => null);
    return p && !Array.isArray(p) ? p : null;
  }

  // ---------- 選ぶ欄の中身 ----------
  function modelOptions() {
    const ms = models();
    return Object.entries(BUNDLED).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')
      + (ms.length ? `<optgroup label="読み込んだモデル">${ms.map((m) => `<option value="${esc(m.key)}">${esc(m.name)}（${esc(m.kind.toUpperCase())}）</option>`).join('')}</optgroup>` : '')
      + '<option value="__add">＋ モデルを読み込む…</option>';
  }
  function poseOptions() {
    const vs = vpds();
    const my = myPoses();
    return Figure.KINDS.map((k) => `<optgroup label="${esc(k.label)}">${Figure.POSES.filter((p) => p.kind === k.id).map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}</optgroup>`).join('')
      + (my.length ? `<optgroup label="自分のポーズ">${my.map((p) => `<option value="${Figure.MY}${esc(p.key)}">${esc(p.name)}</option>`).join('')}</optgroup>` : '')
      + (vs.length ? `<optgroup label="読み込んだポーズ（VPD）">${vs.map((v) => `<option value="vpd:${esc(v.key)}">${esc(v.name)}</option>`).join('')}</optgroup>` : '')
      + '<option value="__addvpd">＋ ポーズのファイル（VPD・VRMA）を読み込む…</option>';
  }
  const lensOptions = () => Figure.LENSES.map((mm) => `<option value="${mm}">${mm}mm</option>`).join('');
  const controlsOptions = () => Object.entries(Figure.CONTROLS).map(([k, c]) => `<option value="${k}">${esc(c.label)}</option>`).join('');
  const lightOptions = () => '<option value="">光：自由</option>' + Figure.LIGHTS.map((l) => `<option value="${l.id}" title="${esc(l.tip)}">光：${esc(l.label)}</option>`).join('');
  const qualityOptions = () => Object.entries(Figure.QUALITY).map(([k, q]) => `<option value="${k}" title="${esc(q.tip)}">${esc(q.label)}</option>`).join('');
  const poseLabel = (val, G3) => {
    const v = G3 && G3.vpdActive && findVpd(val);
    if (v) return `${v.name}（VPD）`;
    const id = G3 ? G3.pose : val;
    if (id === 'edit') return '作っているポーズ';
    const my = findMyPose(id);
    if (my) return my.name;
    return (Figure.POSE[id] || Figure.POSE.stand).label;
  };

  // ---------- 利用条件 ----------
  const PERM = {
    avatar: { everyone: 'だれでも', onlyAuthor: '作者だけ', onlySeparatelyLicensedPerson: '許可された人だけ', Everyone: 'だれでも', OnlyAuthor: '作者だけ', ExplicitlyLicensedPerson: '許可された人だけ' },
    commercial: { personalNonProfit: '個人の非営利だけ', personalProfit: '個人の営利も可', corporation: '法人も可', Allow: '可', Disallow: '不可' },
    modification: { prohibited: '不可', allowModification: '改変は可（改変したものの再配布は不可）', allowModificationRedistribution: '改変・再配布とも可' },
  };
  function termsHtml(info) {
    const rows = [];
    const row = (k, v) => { if (v !== undefined && v !== '' && v !== null) rows.push(`<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`); };
    const link = (k, url) => { if (url) rows.push(`<tr><th>${esc(k)}</th><td class="f-url">${esc(url)}</td></tr>`); };
    if (info && info.meta) {
      const m = info.meta;
      row('名前', m.name);
      row('作者', (m.authors || []).join('、'));
      row('使える人', PERM.avatar[m.avatar] || m.avatar);
      row('商用', PERM.commercial[m.commercial] || m.commercial);
      if (m.redistribution !== undefined) row('再配布', m.redistribution ? '可' : '不可');
      row('改変', PERM.modification[m.modification] || m.modification);
      row('著作権', m.copyright);
      link('ライセンス', m.license);
      link('そのほかの条件', m.otherUrl);
    } else if (info) {
      row('名前', info.modelName || info.name);
      if (info.comment) rows.push(`<tr><th>モデルのコメント</th><td><pre class="f-comment">${esc(info.comment.slice(0, 1500))}</pre></td></tr>`);
      if (info.missing && info.missing.size) row('見つからないテクスチャ', [...info.missing].slice(0, 5).join('、') + (info.missing.size > 5 ? ` ほか${info.missing.size - 5}こ` : ''));
    }
    return rows.length ? `<table class="f-terms-table">${rows.join('')}</table>` : '<p class="muted">モデルの中に利用条件の情報はありませんでした。</p>';
  }
  /** 読み込めたら、名前をモデルの中の名前にそろえる */
  function nameFromInfo(key, info) {
    if (!info || !isCustom(key)) return;
    renameModel(key, (info.meta && info.meta.name) || info.modelName || '');
  }

  // ---------- 見方の設定 ----------
  const settings = () => Figure.cleanViewSettings(read(SET_KEY));
  function saveSettings(patch) {
    const s = { ...settings(), ...patch };
    write(SET_KEY, Figure.cleanViewSettings(s));
    return settings();
  }

  /** ほかの窓で一覧や設定が変わったら呼ぶ */
  function onChange(cb) {
    window.addEventListener('storage', (e) => {
      if (e.key === LIB_KEY) cb('library');
      if (e.key === SET_KEY) cb('settings');
    });
  }

  return {
    BUNDLED, esc, errText,
    models, vpds, findModel, findVpd, isCustom, hasModel, specOf, myPoses, findMyPose, saveMyPose, removeMyPose,
    renameMyPose, removeMyPoses, poseEntries,
    myHands, saveMyHand, removeMyHand, handBones, handShapeOf, handOptions, pickPoseFiles, importPoseFiles, importSummary,
    addModelPath, renameModel, removeModel, addVpdPath, pickModelFile, pickVpdFile, nameFromInfo,
    modelOptions, poseOptions, lensOptions, controlsOptions, qualityOptions, lightOptions, poseLabel, termsHtml,
    settings, saveSettings, onChange,
  };
})();

if (typeof module !== 'undefined') module.exports = FigureLib;
