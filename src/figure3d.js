// お手本窓の「人体」：3D モデル（VRM）を表示して描く練習をする。
// three.js r171 と @pixiv/three-vrm（どちらも MIT）を src/vendor/three に置いて使う。
// ポーズ・角度の決め方・記録の形は figure.js（Figure）にある。ここは表示と操作だけ。
//
// お手本窓（reference.js、ふつうのスクリプト）とは window.Figure3D でつなぐ。
import * as THREE from './vendor/three/three.module.min.js';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from './vendor/three/three-vrm.module.min.js';
import { MMDLoader } from './vendor/three/MMDLoader.js';
import { MMDAnimationHelper } from './vendor/three/MMDAnimationHelper.js';
import { MMDParser } from './vendor/three/mmdparser.module.js';

// Figure（figure.js）はふつうのスクリプトの const なので、window ではなく名前でそのまま使う
const MODEL_URL = { study: 'models/study.vrm', uniform: 'models/uniform.vrm' };
const DEG = Math.PI / 180;

// ---------- 場面 ----------
const canvas = document.getElementById('fig-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -1.5; sun.shadow.camera.right = 1.5;
sun.shadow.camera.top = 2.2; sun.shadow.camera.bottom = -0.5;
sun.shadow.camera.near = 0.1; sun.shadow.camera.far = 10;
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

// 床（影だけ落とす）と、目安の円
const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.ShadowMaterial({ opacity: 0.18 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.565, 64), new THREE.MeshBasicMaterial({ color: 0x9a9aa0, transparent: true, opacity: 0.5 }));
ring.rotation.x = -Math.PI / 2;
ring.position.y = 0.001;
scene.add(ring);

// 椅子（座るポーズのときだけ）
const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.4), new THREE.MeshLambertMaterial({ color: 0xb9a88f }));
seat.castShadow = true; seat.receiveShadow = true;
const seatLegs = new THREE.Group();
for (const [x, z] of [[-0.18, -0.17], [0.18, -0.17], [-0.18, 0.17], [0.18, 0.17]]) {
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1, 0.03), seat.material);
  leg.position.set(x, -0.5, z);
  leg.castShadow = true;
  seatLegs.add(leg);
}
seat.add(seatLegs);
seat.visible = false;
scene.add(seat);

// ---------- 状態 ----------
const V = {
  rig: null, model: '', loading: null,
  pose: 'stand', bones: null, vpd: null,
  yaw: 25, pitch: 8, lens: 50, light: -40, dist: 1, zoom: 1,
  look: 'color', structure: false, visible: true,
  box: new THREE.Box3(), center: new THREE.Vector3(),
  active: false, dirty: true,
};
const orig = new Map(); // メッシュ → 元のマテリアル
const looks = {}; // 見せ方 → (元のマテリアル → 置きかえ)

// ---------- 読み込み ----------
// どの形式のモデルも「リグ」にそろえて扱う：
//   root（場面に置くもの）・bone(VRM のボーン名) → 実際のボーン・pose(ボーン名 → [x,y,z]度)・poseVpd(VPD)・info
const gltfLoader = new GLTFLoader();
gltfLoader.register((parser) => new VRMLoaderPlugin(parser));
const mmdLoader = new MMDLoader();
const mmdHelper = new MMDAnimationHelper({ pmxAnimation: true });
// テクスチャは後から届くので、1つ届くたびに描き直す（でないと、届く前の何も無い絵のまま）
mmdLoader.manager.onProgress = () => { V.dirty = true; };
mmdLoader.manager.onLoad = () => { V.dirty = true; };
const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
const fileUrl = (p) => window.__TAURI__.core.convertFileSrc(p);

/** 胸・上胸のボーンが無いモデルでは、その回転を親（背骨・胸）にまとめる */
function foldBones(bones, has) {
  const out = {};
  for (const [k, r] of Object.entries(bones)) out[k] = new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG, 'XYZ'));
  for (const [child, parent] of [['upperChest', 'chest'], ['chest', 'spine']]) {
    if (out[child] && !has(child)) {
      out[parent] = (out[parent] || new THREE.Quaternion()).multiply(out[child]);
      delete out[child];
    }
  }
  return out;
}

async function vrmRig(url, info) {
  const gltf = await gltfLoader.loadAsync(url);
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('VRM として読めませんでした');
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  if (vrm.meta && vrm.meta.metaVersion === '0') VRMUtils.rotateVRM0(vrm);
  // 揺れもの（髪・スカート）は止めておく（ポーズが決まったまま動かないように）
  if (vrm.springBoneManager) vrm.springBoneManager.reset();
  const h = vrm.humanoid;
  return {
    kind: 'vrm',
    root: vrm.scene,
    info: { ...info, meta: vrmMeta(vrm.meta) },
    bone: (name) => h.getRawBoneNode(name),
    pose(bones) {
      h.resetNormalizedPose();
      const qs = foldBones(bones, (n) => !!h.getNormalizedBoneNode(n));
      for (const [name, q] of Object.entries(qs)) {
        const node = h.getNormalizedBoneNode(name);
        if (node) node.quaternion.copy(q);
      }
      h.update(); // 正規化したボーン → 実際のボーン（揺れものは動かさない）
    },
    poseVpd: null,
    dispose() { VRMUtils.deepDispose(vrm.scene); },
  };
}

/** VRM の利用条件（0.x と 1.0 の書き方の違いをそろえる） */
function vrmMeta(m) {
  if (!m) return null;
  if (m.metaVersion === '0') {
    return {
      name: m.title || '', authors: m.author ? [m.author] : [], version: m.version || '',
      avatar: m.allowedUserName || '', commercial: m.commercialUssageName || '',
      violent: m.violentUssageName || '', sexual: m.sexualUssageName || '',
      license: m.licenseName || '', otherUrl: m.otherLicenseUrl || m.otherPermissionUrl || '',
    };
  }
  return {
    name: m.name || '', authors: m.authors || [], version: m.version || '',
    avatar: m.avatarPermission || '', commercial: m.commercialUsage || '',
    redistribution: m.allowRedistribution, modification: m.modification || '',
    credit: m.creditNotation || '', license: m.licenseUrl || '', otherUrl: m.otherLicenseUrl || '',
    copyright: m.copyrightInformation || '',
  };
}

// MMD（PMX・PMD）の標準的なボーン名。上から順に探す
const MMD_BONES = {
  hips: ['センター', 'グルーブ', '下半身'], spine: ['上半身'], chest: ['上半身2'], upperChest: ['上半身3'],
  neck: ['首'], head: ['頭'],
};
for (const [s, j] of [['left', '左'], ['right', '右']]) {
  Object.assign(MMD_BONES, {
    [`${s}Shoulder`]: [`${j}肩`], [`${s}UpperArm`]: [`${j}腕`], [`${s}LowerArm`]: [`${j}ひじ`], [`${s}Hand`]: [`${j}手首`],
    [`${s}UpperLeg`]: [`${j}足`], [`${s}LowerLeg`]: [`${j}ひざ`], [`${s}Foot`]: [`${j}足首`],
  });
}
const MMD_RES = 'oekaki-mmd-res/'; // テクスチャの場所の目印（URL を作り直す）
const MMD_SCALE = 0.08; // MMD の1 = 8cm

/** パスを比べられる形にする（区切りをそろえ、. と .. をたどり、小文字に） */
function normPath(p) {
  const out = [];
  for (const part of String(p).split(/[\\/]+/)) {
    if (part === '.' || part === '') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('\\').toLowerCase();
}

function decodeText(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) { return new TextDecoder('shift_jis').decode(buf); }
}

async function mmdRig(path, kind, textures, info) {
  const res = await fetch(fileUrl(path));
  if (!res.ok) throw new Error(`ファイルを読めませんでした（${res.status}）`);
  const buf = await res.arrayBuffer();
  const parser = new MMDParser.Parser();
  const data = kind === 'pmd' ? parser.parsePmd(buf, true) : parser.parsePmx(buf, true);
  // テクスチャは、モデルのフォルダの中で許可したファイルから探す（大文字・小文字の違いは無視）
  const dir = path.replace(/[\\/][^\\/]*$/, '');
  const texMap = new Map((textures || []).map((t) => [normPath(t), t]));
  const missing = new Set();
  mmdLoader.manager.setURLModifier((url) => {
    if (!url.startsWith(MMD_RES)) return url;
    const rel = url.slice(MMD_RES.length);
    if (/[\\/]$/.test(rel) || rel === '') return 'data:,'; // ファイル名の無い指定（使っていない欄）
    const hit = texMap.get(normPath(dir + '\\' + rel));
    if (!hit) { missing.add(rel); return 'data:,'; }
    return fileUrl(hit);
  });
  const mesh = mmdLoader.meshBuilder.build(data, MMD_RES, undefined, () => {});
  // 表情（モーフ）が1つも無いモデルでは、空のモーフが残るとシェーダーが作れないので外す
  const ma = mesh.geometry.morphAttributes;
  if (!ma.position || ma.position.length === 0) {
    delete ma.position;
    delete ma.normal;
    mesh.morphTargetInfluences = undefined;
    mesh.morphTargetDictionary = undefined;
  }
  mesh.scale.setScalar(MMD_SCALE);
  const root = new THREE.Group();
  root.add(mesh);
  const byName = (n) => mesh.skeleton.getBoneByName(n) || null;
  const map = {};
  for (const [k, names] of Object.entries(MMD_BONES)) map[k] = names.map(byName).find(Boolean) || null;
  if (!map.hips || !map.leftUpperArm || !map.rightUpperArm || !map.leftUpperLeg) {
    throw new Error('MMD の標準的なボーン（センター・腕・足など）が見つかりません');
  }

  // 休みの形（たいてい腕を下げた A ポーズ）から T ポーズにする回転を、ボーンごとに求める
  mesh.pose();
  root.updateMatrixWorld(true);
  const local = (b) => mesh.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
  // 向き：左腕が +X ならモデルは +Z を向いている。逆なら 180° 回して、ポーズの回転も合わせる
  const facing = local(map.leftUpperArm).x >= 0 ? 1 : -1;
  const flip = facing < 0 ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI) : null;
  if (flip) root.rotation.y = Math.PI;
  const worldCorr = new Map();
  for (const [s, k] of [['left', 1], ['right', -1]]) {
    const arm = map[`${s}UpperArm`], el = map[`${s}LowerArm`], wr = map[`${s}Hand`];
    if (!arm || !el) continue;
    const dT = new THREE.Vector3(k * facing, 0, 0);
    const pa = local(arm), pe = local(el);
    const cArm = new THREE.Quaternion().setFromUnitVectors(pe.clone().sub(pa).normalize(), dT);
    worldCorr.set(arm, cArm);
    if (wr) {
      const fore = local(wr).sub(pe).applyQuaternion(cArm).normalize();
      worldCorr.set(el, new THREE.Quaternion().setFromUnitVectors(fore, dT).multiply(cArm));
    }
  }
  const W = new Map();
  const wOf = (b) => {
    if (!b || !b.isBone) return new THREE.Quaternion();
    if (W.has(b)) return W.get(b);
    const q = worldCorr.has(b) ? worldCorr.get(b).clone() : wOf(b.parent).clone();
    W.set(b, q);
    return q;
  };
  mesh.skeleton.bones.forEach(wOf);

  return {
    kind,
    root,
    info: { ...info, comment: (data.metadata.comment || '').trim(), modelName: data.metadata.modelName || '', missing },
    bone: (name) => map[name] || null,
    pose(bones) {
      const qs = foldBones(bones, (n) => !!map[n]);
      const Q = new Map();
      for (const [name, q] of Object.entries(qs)) {
        if (!map[name]) continue;
        Q.set(map[name], flip ? flip.clone().multiply(q).multiply(flip.clone().invert()) : q);
      }
      // ボーンごとの回転 = 親の T ポーズの向き⁻¹ × ポーズの回転 × 自分の T ポーズの向き
      const list = [];
      for (const b of mesh.skeleton.bones) {
        const wp = wOf(b.parent);
        const q = wp.clone().invert().multiply(Q.get(b) || new THREE.Quaternion()).multiply(wOf(b));
        if (Math.abs(q.w) < 0.999999) list.push({ name: b.name, translation: [0, 0, 0], quaternion: q.toArray() });
      }
      mmdHelper.pose(mesh, { bones: list }, { resetPose: true, ik: false, grant: true });
    },
    poseVpd(vpd) {
      mmdHelper.pose(mesh, vpd, { resetPose: true, ik: true, grant: true });
    },
    dispose() {
      mesh.geometry.dispose();
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => {
        for (const k of ['map', 'matcap', 'gradientMap']) if (m[k] && m[k].dispose) m[k].dispose();
        m.dispose();
      });
    },
  };
}

/**
 * モデルを読み込む。spec は "study" / "uniform"（同梱）か、{ key, path }（自分で用意したファイル）。
 * 読み込んだら、そのモデルの情報（名前・利用条件・PMX のコメントなど）を返す
 */
async function loadModel(spec) {
  const key = typeof spec === 'string' ? (MODEL_URL[spec] ? spec : 'study') : spec.key;
  if (V.model === key && V.rig) return V.rig.info;
  if (V.loading && V.loading.key === key) return (await V.loading.p).info;
  const p = (async () => {
    setStatus('モデルを読み込み中…');
    if (typeof spec === 'string') return vrmRig(MODEL_URL[key], { key, kind: 'vrm', name: key, bundled: true });
    const f = await invoke('allow_model', { path: spec.path });
    if (f.kind === 'vpd') throw new Error('これはポーズ（VPD）のファイルです');
    const info = { key, kind: f.kind, name: f.name, path: f.path };
    if (f.kind === 'vrm') return vrmRig(fileUrl(f.path), info);
    return mmdRig(f.path, f.kind, f.textures, info);
  })();
  V.loading = { key, p };
  try {
    const rig = await p;
    if (V.loading && V.loading.key !== key) { rig.dispose(); return rig.info; } // 途中で別のモデルに替えた
    if (V.rig) {
      scene.remove(V.rig.root);
      V.rig.dispose();
      for (const k of Object.keys(looks)) delete looks[k];
    }
    orig.clear();
    rig.root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
        orig.set(o, o.material);
      }
    });
    V.rig = rig;
    V.model = key;
    scene.add(rig.root);
    if (V.vpd && rig.poseVpd) applyVpd(V.vpd);
    else applyPose(V.pose, V.bones);
    applyLook();
    setStatus('');
    return rig.info;
  } catch (e) {
    setStatus('モデルを読み込めませんでした');
    throw e;
  } finally {
    if (V.loading && V.loading.p === p) V.loading = null;
  }
}

// ---------- ポーズ ----------
const tmpV = new THREE.Vector3();

function applyPose(id, bones) {
  V.pose = Figure.POSE[id] ? id : 'stand';
  V.bones = bones || Figure.boneRotations(Figure.POSE[V.pose]);
  V.vpd = null;
  if (!V.rig) return;
  V.rig.root.position.set(0, 0, 0);
  V.rig.pose(V.bones);
  settle(Figure.POSE[V.pose]);
}

/** VPD のポーズ（PMX・PMD のモデルだけ） */
function applyVpd(vpd) {
  V.vpd = vpd;
  if (!V.rig || !V.rig.poseVpd) return false;
  V.rig.root.position.set(0, 0, 0);
  V.rig.poseVpd(vpd);
  settle({});
  return true;
}

/** 床に足（座るポーズなら腰）を着けて、表示の範囲と骨組みを合わせる */
function settle(pose) {
  const root = V.rig.root;
  root.updateMatrixWorld(true);
  const box = skinnedBox(root);
  let lift = -box.min.y;
  if (pose.air) lift += 0.28;
  root.position.y = lift;
  root.updateMatrixWorld(true);
  V.box.copy(box).translate(new THREE.Vector3(0, lift, 0));
  V.box.getCenter(V.center);
  placeSeat(pose);
  updateStructure();
  V.dirty = true;
}

/** スキンを適用した後の形の箱（SkinnedMesh の境界を計算し直す） */
function skinnedBox(root) {
  const box = new THREE.Box3();
  root.traverse((o) => {
    if (o.isSkinnedMesh) {
      o.computeBoundingBox();
      const b = o.boundingBox.clone().applyMatrix4(o.matrixWorld);
      box.union(b);
    } else if (o.isMesh) {
      box.expandByObject(o);
    }
  });
  return box;
}

function bonePos(name, out = new THREE.Vector3()) {
  const n = V.rig && V.rig.bone(name);
  return n ? n.getWorldPosition(out) : null;
}

function placeSeat(pose) {
  seat.visible = !!pose.seat;
  if (!pose.seat || !V.rig) return;
  const l = bonePos('leftUpperLeg'), r = bonePos('rightUpperLeg');
  const hips = bonePos('hips');
  const y = Math.min(l.y, r.y) - 0.085;
  seat.position.set(hips.x, y - 0.02, hips.z + 0.06);
  seatLegs.children.forEach((leg) => { leg.scale.y = Math.max(0.05, y - 0.02); leg.position.y = -leg.scale.y / 2; });
  // 椅子を含めて箱を広げる
  V.box.expandByPoint(new THREE.Vector3(seat.position.x, 0, seat.position.z + 0.2));
}

// ---------- 見せ方（色・粘土・2階調・シルエット） ----------
// 粘土などに替えても、髪や目の形（テクスチャの透明な部分）は元のテクスチャで切り抜く
function alphaOnly(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <map_fragment>',
      '#ifdef USE_MAP\n  diffuseColor.a *= texture2D( map, vMapUv ).a;\n#endif',
    );
  };
  mat.customProgramCacheKey = () => 'alpha-only';
  return mat;
}

let toonGrad = null;
function toonGradient() {
  if (toonGrad) return toonGrad;
  const data = new Uint8Array([90, 90, 90, 255, 235, 235, 235, 255]);
  toonGrad = new THREE.DataTexture(data, 2, 1, THREE.RGBAFormat);
  toonGrad.minFilter = toonGrad.magFilter = THREE.NearestFilter;
  toonGrad.needsUpdate = true;
  return toonGrad;
}

function makeLook(kind, m) {
  const common = {
    map: m.map || null,
    transparent: !!m.transparent,
    alphaTest: m.alphaTest || 0,
    side: m.side,
    depthWrite: m.depthWrite,
  };
  // 目のハイライトなど、重ねて描く小さな部品は粘土では消す（白い四角に見えるため）
  const overlayPart = m.transparent && /Highlight|EyeIris|FaceBrow|Eyeline/i.test(m.name || '');
  let mat;
  if (kind === 'clay') mat = new THREE.MeshLambertMaterial({ ...common, color: 0xd9d6d0 });
  else if (kind === 'toon') mat = new THREE.MeshToonMaterial({ ...common, color: 0xe9e6e0, gradientMap: toonGradient() });
  else mat = new THREE.MeshBasicMaterial({ ...common, color: 0x33363d });
  if (overlayPart && kind !== 'silhouette') mat.visible = false;
  if (overlayPart && kind === 'silhouette') mat.visible = false;
  return alphaOnly(mat);
}

function applyLook() {
  if (!V.rig) return;
  const kind = V.look;
  V.rig.root.traverse((o) => {
    if (!o.isMesh || !orig.has(o)) return;
    const base = orig.get(o);
    if (kind === 'color') { o.material = base; return; }
    const cache = (looks[kind] = looks[kind] || new Map());
    const conv = (m) => {
      if (!cache.has(m)) cache.set(m, makeLook(kind, m));
      return cache.get(m);
    };
    o.material = Array.isArray(base) ? base.map(conv) : conv(base);
  });
  // シルエットでは影と床の円を消す
  floor.visible = kind !== 'silhouette';
  ring.visible = kind !== 'silhouette';
  V.dirty = true;
}

// ---------- 骨組み（答え合わせで重ねる箱と円柱） ----------
const structure = new THREE.Group();
structure.visible = false;
scene.add(structure);
const SEG = [
  ['leftUpperArm', 'leftLowerArm', 0.036], ['leftLowerArm', 'leftHand', 0.028],
  ['rightUpperArm', 'rightLowerArm', 0.036], ['rightLowerArm', 'rightHand', 0.028],
  ['leftUpperLeg', 'leftLowerLeg', 0.06], ['leftLowerLeg', 'leftFoot', 0.04],
  ['rightUpperLeg', 'rightLowerLeg', 0.06], ['rightLowerLeg', 'rightFoot', 0.04],
  ['neck', 'head', 0.032],
];
const lineMat = new THREE.LineBasicMaterial({ color: 0xe0463a, transparent: true, opacity: 0.95, depthTest: false });
const faceMat = new THREE.MeshBasicMaterial({ color: 0xe0463a, transparent: true, opacity: 0.12, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const backMat = new THREE.LineBasicMaterial({ color: 0xe0463a, transparent: true, opacity: 0.3, depthTest: false });

function wireOf(geo) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, faceMat));
  g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 1), lineMat));
  g.renderOrder = 10;
  g.children.forEach((c) => { c.renderOrder = 10; });
  return g;
}
// 円柱：薄い面＋両端の楕円（向きがわかるように）＋縦の線4本
const cylinders = SEG.map(([, , r]) => {
  const g = new THREE.Group();
  const face = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r, 1, 16, 1, true), faceMat);
  face.renderOrder = 10;
  g.add(face);
  const rr = (y) => r * (y > 0 ? 0.85 : 1); // 根元（下側 = -0.5）を太く
  for (const y of [0.5, -0.5]) {
    const ell = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 24 }, (_, i) => new THREE.Vector3(Math.cos(i / 24 * Math.PI * 2) * rr(y), y, Math.sin(i / 24 * Math.PI * 2) * rr(y))),
    ), lineMat);
    ell.renderOrder = 10;
    g.add(ell);
  }
  const pts = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * rr(-0.5), -0.5, Math.sin(a) * rr(-0.5)), new THREE.Vector3(Math.cos(a) * rr(0.5), 0.5, Math.sin(a) * rr(0.5)));
  }
  const sides = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), lineMat);
  sides.renderOrder = 10;
  g.add(sides);
  structure.add(g);
  return g;
});
const chestBox = wireOf(new THREE.BoxGeometry(1, 1, 1));
const pelvisBox = wireOf(new THREE.BoxGeometry(1, 1, 1));
const headBall = (() => {
  const g = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), faceMat);
  g.add(ball);
  const circle = (axis) => {
    const pts = Array.from({ length: 48 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2;
      return axis === 'x' ? new THREE.Vector3(0, Math.cos(a), Math.sin(a)) : axis === 'y' ? new THREE.Vector3(Math.cos(a), 0, Math.sin(a)) : new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    });
    const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), lineMat);
    l.renderOrder = 10;
    return l;
  };
  g.add(circle('x'), circle('y'), circle('z'));
  g.renderOrder = 10;
  return g;
})();
// 背骨の線
const spineLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 5 }, () => new THREE.Vector3())), lineMat);
spineLine.renderOrder = 10;
// 重心の線（首の付け根から真下）
const plumb = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), backMat);
plumb.renderOrder = 10;
structure.add(chestBox, pelvisBox, headBall, spineLine, plumb);

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);

function updateStructure() {
  structure.visible = V.structure && !!V.rig;
  if (!structure.visible) return;
  SEG.forEach(([a, b], i) => {
    const pa = bonePos(a, _a), pb = bonePos(b, _b);
    const g = cylinders[i];
    if (!pa || !pb) { g.visible = false; return; }
    g.visible = true;
    const len = pa.distanceTo(pb);
    g.position.copy(pa).add(pb).multiplyScalar(0.5);
    g.quaternion.setFromUnitVectors(_up, tmpV.copy(pb).sub(pa).normalize());
    g.scale.set(1, len, 1);
  });
  const rig = V.rig;
  // 胸の箱：上胸（なければ胸）の向き。幅は肩の間、高さは胸から首まで
  const chest = rig.bone('upperChest') || rig.bone('chest') || rig.bone('spine');
  const ls = bonePos('leftUpperArm', new THREE.Vector3()), rs = bonePos('rightUpperArm', new THREE.Vector3());
  const hips = bonePos('hips', new THREE.Vector3());
  const spine = bonePos('spine', new THREE.Vector3()) || hips.clone();
  const chestP = bonePos('chest', new THREE.Vector3()) || spine.clone();
  const headP = bonePos('head', new THREE.Vector3()) || chestP.clone();
  const neck = bonePos('neck', new THREE.Vector3()) || headP.clone();
  const lu = bonePos('leftUpperLeg', new THREE.Vector3()), ru = bonePos('rightUpperLeg', new THREE.Vector3());
  if (!ls || !rs || !lu || !ru || !rig.bone('head')) { structure.visible = false; return; }
  if (chest) {
    chest.getWorldQuaternion(_q);
    const w = ls.distanceTo(rs) * 0.82;
    const hgt = neck.distanceTo(chestP) * 1.15;
    chestBox.quaternion.copy(_q);
    chestBox.scale.set(w, hgt, w * 0.6);
    chestBox.position.copy(neck).add(chestP).multiplyScalar(0.5);
  }
  const hipsNode = rig.bone('hips');
  hipsNode.getWorldQuaternion(_q);
  const pw = lu.distanceTo(ru) * 1.75;
  pelvisBox.quaternion.copy(_q);
  pelvisBox.scale.set(pw, pw * 0.6, pw * 0.62);
  pelvisBox.position.copy(hips).add(lu).add(ru).multiplyScalar(1 / 3);
  // 頭：頭のボーンから少し上が頭の中心
  const headNode = rig.bone('head');
  headNode.getWorldQuaternion(_q);
  headBall.quaternion.copy(_q);
  headBall.position.copy(headP).add(tmpV.set(0, 0.085, 0.012).applyQuaternion(_q));
  headBall.scale.setScalar(0.098);
  const sp = spineLine.geometry.attributes.position;
  [hips, spine, chestP, neck, headP].forEach((p, i) => sp.setXYZ(i, p.x, p.y, p.z));
  sp.needsUpdate = true;
  const pp = plumb.geometry.attributes.position;
  pp.setXYZ(0, neck.x, neck.y, neck.z);
  pp.setXYZ(1, neck.x, 0, neck.z);
  pp.needsUpdate = true;
  V.dirty = true;
}

// ---------- カメラ ----------
function size() {
  const r = canvas.parentElement.getBoundingClientRect();
  return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
}

function updateCamera() {
  const { w, h } = size();
  const fov = Figure.lensFov(V.lens);
  camera.fov = fov;
  camera.aspect = w / h;
  // 全身（椅子も含む）が入る距離
  const bh = Math.max(0.6, V.box.max.y - V.box.min.y);
  const bw = Math.max(0.4, Math.hypot(V.box.max.x - V.box.min.x, V.box.max.z - V.box.min.z));
  const vfov = fov * DEG;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const need = Math.max((bh * 0.56) / Math.tan(vfov / 2), (bw * 0.56) / Math.tan(hfov / 2)) + bw * 0.3;
  const dist = need / V.zoom;
  const yaw = V.yaw * DEG, pitch = V.pitch * DEG;
  const tgt = V.center;
  camera.position.set(
    tgt.x + dist * Math.cos(pitch) * Math.sin(yaw),
    tgt.y + dist * Math.sin(pitch),
    tgt.z + dist * Math.cos(pitch) * Math.cos(yaw),
  );
  camera.near = Math.max(0.02, dist - 3);
  camera.far = dist + 5;
  camera.lookAt(tgt);
  camera.updateProjectionMatrix();
  // 光：カメラから見た向き（0＝カメラの真後ろから、＋＝カメラの右から、±180＝逆光）
  const la = (V.yaw + V.light) * DEG;
  sun.position.set(V.center.x + Math.sin(la) * 3, V.center.y + 2.6, V.center.z + Math.cos(la) * 3);
  sun.target.position.copy(V.center);
}

function resize() {
  const { w, h } = size();
  renderer.setSize(w, h, false);
  V.dirty = true;
}
new ResizeObserver(resize).observe(canvas.parentElement);

function frame() {
  requestAnimationFrame(frame);
  if (!V.active || !V.dirty) return;
  V.dirty = false;
  updateCamera();
  if (V.rig) V.rig.root.visible = V.visible;
  seat.visible = V.visible && !!(Figure.POSE[V.pose] || {}).seat;
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// ---------- 操作（ドラッグで回す・ホイールで寄る） ----------
let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  if (!V.interactive) return;
  drag = { x: e.clientX, y: e.clientY, yaw: V.yaw, pitch: V.pitch, light: V.light, shift: e.shiftKey };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (drag.shift) {
    V.light = Math.round(((drag.light - dx * 0.5 + 540) % 360) - 180);
  } else {
    V.yaw = Math.round(((drag.yaw - dx * 0.4 + 540) % 360) - 180);
    V.pitch = Math.max(-80, Math.min(85, Math.round(drag.pitch + dy * 0.3)));
  }
  V.dirty = true;
  emitChange();
});
const endDrag = () => { drag = null; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', (e) => {
  if (!V.interactive) return;
  e.preventDefault();
  V.zoom = Math.max(0.6, Math.min(4, V.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
  V.dirty = true;
}, { passive: false });

let changeCb = null;
function emitChange() { if (changeCb) changeCb(view()); }
function view() { return { yaw: V.yaw, pitch: V.pitch, lens: V.lens, light: V.light }; }

// ---------- 状態表示 ----------
function setStatus(msg) {
  const el = document.getElementById('fig-loading');
  if (!el) return;
  el.textContent = msg;
  el.hidden = !msg;
}

// ---------- お手本窓に渡す ----------
window.Figure3D = {
  ready: true,
  /** 人体モードを開いた・閉じた */
  setActive(on) {
    V.active = !!on;
    if (on) { resize(); V.dirty = true; }
  },
  /** モデルを替える（"study" / "uniform" か { key, path }）。読み込んだモデルの情報を返す */
  async setModel(spec) { const info = await loadModel(spec); V.dirty = true; return info; },
  /** VPD のポーズを読み込んで当てる。PMX・PMD のモデルでないときは false */
  async loadVpd(path) {
    const f = await invoke('allow_model', { path });
    if (f.kind !== 'vpd') throw new Error('VPD のファイルではありません');
    const res = await fetch(fileUrl(f.path));
    if (!res.ok) throw new Error(`ファイルを読めませんでした（${res.status}）`);
    const vpd = new MMDParser.Parser().parseVpd(decodeText(await res.arrayBuffer()), true);
    if (!vpd || !Array.isArray(vpd.bones)) throw new Error('VPD として読めませんでした');
    const ok = applyVpd(vpd);
    if (!ok) V.vpd = null;
    return { ok, name: f.name, bones: vpd.bones.length };
  },
  /** 今のモデルで VPD のポーズが使えるか */
  get canVpd() { return !!(V.rig && V.rig.poseVpd); },
  get vpdActive() { return !!V.vpd; },
  get info() { return V.rig ? V.rig.info : null; },
  setPose(id, { jitter = 0 } = {}) {
    const p = Figure.POSE[id] || Figure.POSE.stand;
    applyPose(p.id, Figure.boneRotations(p, jitter));
  },
  setView(v) {
    if (v.yaw !== undefined) V.yaw = v.yaw;
    if (v.pitch !== undefined) V.pitch = v.pitch;
    if (v.lens !== undefined) V.lens = v.lens;
    if (v.light !== undefined) V.light = v.light;
    if (v.zoom !== undefined) V.zoom = v.zoom;
    V.dirty = true;
  },
  view,
  setLook(kind) { V.look = ['color', 'clay', 'toon', 'silhouette'].includes(kind) ? kind : 'color'; applyLook(); },
  setStructure(on) { V.structure = !!on; updateStructure(); V.dirty = true; },
  /** 記憶で描くときに隠す */
  setVisible(on) { V.visible = !!on; V.dirty = true; },
  /** ドラッグで回せるか（ドリル中は回せない） */
  setInteractive(on) { V.interactive = !!on; canvas.classList.toggle('locked', !on); },
  onChange(cb) { changeCb = cb; },
  get pose() { return V.pose; },
  get model() { return V.model; },
  /** テスト用：今のボーンの世界座標 */
  _bone(name) { const p = bonePos(name); return p ? [p.x, p.y, p.z] : null; },
  _redraw() { V.dirty = true; },
};
V.interactive = true;
window.dispatchEvent(new Event('figure3d-ready'));
