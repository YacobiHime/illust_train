// 3D モデル（VRM・PMX・PMD）を表示して、描く練習に使う。
// お手本窓の「人体」と、メイン窓の「3Dモデル」タブの両方で使う：createFigureView() で1つの表示を作る。
// ページに #fig-canvas があれば window.Figure3D、#m3d-canvas があれば window.Model3D を作る（下の「起動」）。
//
// three.js r171・@pixiv/three-vrm・three-gpu-pathtracer・three-mesh-bvh（どれも MIT）を src/vendor/three に置いて使う。
// ポーズ・角度の決め方・操作方法・画質の決まりは figure.js（Figure）にある。ここは表示と操作だけ。
import * as THREE from './vendor/three/three.module.min.js';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, MToonMaterial, VRMSpringBoneCollider, VRMSpringBoneColliderShapePlane, VRMSpringBoneColliderShapeCapsule } from './vendor/three/three-vrm.module.min.js';
import { MMDLoader } from './vendor/three/MMDLoader.js';
import { MMDAnimationHelper } from './vendor/three/MMDAnimationHelper.js';
import { MMDParser } from './vendor/three/mmdparser.module.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';
import { OutlineEffect } from './vendor/three/OutlineEffect.js';
import { EffectComposer } from './vendor/three/EffectComposer.js';
import { Pass } from './vendor/three/Pass.js';
import { GTAOPass } from './vendor/three/GTAOPass.js';
import { OutputPass } from './vendor/three/OutputPass.js';
import { createAnimeShade, KIND } from './anime-shade.js';
import { createProps } from './figure-props.js';
import { createDrape } from './figure-cloth.js';
import { createSway } from './figure-sway.js';
import { WebGLPathTracer, PathTracingSceneGenerator, GradientEquirectTexture } from './vendor/three/three-gpu-pathtracer.module.js';

// Figure（figure.js）はふつうのスクリプトの const なので、window ではなく名前でそのまま使う
const MODEL_URL = { study: 'models/study.vrm', uniform: 'models/uniform.vrm' };
const DEG = Math.PI / 180;
const RT_MAX_SAMPLES = 400; // レイトレーシングはここまで重ねたら止める（GPU を休ませる）

// ---------- 読み込み（表示どうしで共有） ----------
// どの形式のモデルも「リグ」にそろえて扱う：
//   root（場面に置くもの）・bone(VRM のボーン名) → 実際のボーン・pose(ボーン名 → [x,y,z]度)・poseVpd(VPD)・info
//   sway（髪・スカートなど、揺れもののボーン）・hang(…)（揺れものを、今のポーズで落ち着く形にする。できないモデルは null）
const gltfLoader = new GLTFLoader();
gltfLoader.register((parser) => new VRMLoaderPlugin(parser));
const mmdLoader = new MMDLoader();
const mmdHelper = new MMDAnimationHelper({ pmxAnimation: true });
const views = new Set();
// テクスチャは後から届くので、1つ届くたびに描き直す（でないと、届く前の何も無い絵のまま）
const redrawAll = () => views.forEach((v) => v.texturesArrived());
mmdLoader.manager.onProgress = redrawAll;
mmdLoader.manager.onLoad = redrawAll;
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
  // VRM 0.x は後ろ（−Z）を向いて作られているので、半回転させる。ボーンの軸も逆向きなので、ポーズの x と z の符号を変えて当てる
  const turned = !!vrm.meta && vrm.meta.metaVersion === '0';
  if (turned) VRMUtils.rotateVRM0(vrm);
  const h = vrm.humanoid;
  // スカートの布の形まで計算するのは、確かめてある同梱のモデルだけ（作りの違うモデルでは、かえって崩れることがある）
  const hanger = vrm.springBoneManager && vrm.springBoneManager.joints.size ? vrmHanger(vrm, !!info.bundled) : null;
  const drape = info.bundled && hanger && hanger.skirts.size ? createDrape(vrm.scene, hanger.skirts, hanger.legs) : null;
  const poseTo = (qs, t = 1) => { // t：0＝T ポーズ 〜 1＝そのポーズ
    h.resetNormalizedPose();
    for (const [name, q] of Object.entries(qs)) {
      const node = h.getNormalizedBoneNode(name);
      if (node) node.quaternion.identity().slerp(q, t);
    }
    h.update(); // 正規化したボーン → 実際のボーン（揺れものは動かさない）
  };
  const turnsOf = (bones) => {
    const qs = foldBones(bones, (n) => !!h.getNormalizedBoneNode(n));
    if (turned) for (const q of Object.values(qs)) q.set(-q.x, q.y, -q.z, q.w);
    return qs;
  };
  return {
    kind: 'vrm',
    root: vrm.scene,
    info: { ...info, meta: vrmMeta(vrm.meta) },
    bone: (name) => h.getRawBoneNode(name),
    has: (name) => !!h.getNormalizedBoneNode(name),
    pose(bones) { poseTo(turnsOf(bones)); },
    sway: hanger ? hanger.bones : new Set(),
    /**
     * 揺れものを、このポーズで落ち着く形にする。pose() の後、床の高さを合わせてから呼ぶ。
     *   seat：椅子の座面 { y, x0, x1, z0, z1 }（座らないときは null）。live：ドラッグの途中（今の形から少しだけ進める）
     */
    hang: hanger && ((bones, { seat = null, live = false } = {}) => {
      const seatY = seat && seat.y;
      if (live) {
        hanger.step(4, seatY);
        if (drape) { vrm.scene.updateMatrixWorld(true); drape.follow({ floor: 0, seat }); drape.settle({ seat }, 4); }
        return;
      }
      const qs = turnsOf(bones), N = 26;
      poseTo(qs, 0);
      hanger.reset();
      if (drape) { vrm.scene.updateMatrixWorld(true); drape.begin(); }
      // T ポーズから少しずつ動かす（いきなり変えると、スカートが脚を通り抜けてしまう）
      for (let i = 1; i <= N; i++) {
        const t = i / N;
        poseTo(qs, t * t * (3 - 2 * t));
        hanger.step(1, t > 0.7 ? seatY : null, t > 0.7);
        if (drape) { vrm.scene.updateMatrixWorld(true); drape.follow(t > 0.7 ? { floor: 0, seat } : {}); }
      }
      hanger.step(22, seatY);
      if (drape) { vrm.scene.updateMatrixWorld(true); drape.settle({ seat }); }
    }),
    cloth: drape ? drape.meshes : new Set(),
    poseVpd: null,
    dispose() { VRMUtils.deepDispose(vrm.scene); },
  };
}

/**
 * VRM の揺れもの（髪・スカートなど）の落ち着く形を求める。動かし続けはしない（絵を描くお手本なので、止まっている方がよい）。
 * 作者が決めた硬さと当たりはそのまま使い、次の3つを足す：
 *   ・体が傾いたときだけ、その分の重力をかける（まっすぐ立っているときは、作者が作った形のまま）
 *   ・スカートは、作者が作った形より太ももに近づかない（座ったときに、太ももが布を突き抜けないように）
 *   ・床と、椅子の座面より下へは行かない
 * cloth：スカートは figure-cloth.js で布として計算するので、揺れものとしては動かさない
 */
function vrmHanger(vrm, cloth = false) {
  const springs = vrm.springBoneManager;
  const bone = (n) => vrm.humanoid.getRawBoneNode(n);
  const under = (o, top) => { for (; o && top; o = o.parent) if (o === top) return true; return false; };
  const posOf = (o) => o.getWorldPosition(new THREE.Vector3());
  const collider = (shape, parent) => { const c = new VRMSpringBoneCollider(shape); parent.add(c); return c; };
  const plane = () => { const c = collider(new VRMSpringBoneColliderShapePlane({ normal: new THREE.Vector3(0, 1, 0) }), vrm.scene); c.position.y = -100; return c; };
  const ground = plane(), seat = plane();
  const legs = ['left', 'right'].map((s) => [bone(`${s}UpperLeg`), bone(`${s}LowerLeg`)]).filter(([u, l]) => u && l);
  const hips = bone('hips'), spine = bone('spine');
  const bones = new Set(), skirts = new Set();
  const list = [];
  vrm.scene.updateMatrixWorld(true);
  for (const j of springs.joints) {
    j.bone.traverse((o) => bones.add(o));
    // スカート：腰か太ももから下がっているもの（すねから下がるものは除く）
    const own = legs.findIndex(([u]) => under(j.bone, u));
    const skirt = !legs.some(([, l]) => under(j.bone, l)) && (own >= 0 || (under(j.bone, hips) && !under(j.bone, spine)));
    if (skirt) skirts.add(j.bone);
    if (skirt && cloth) continue;
    const keep = [];
    if (skirt) {
      const tail = j.child ? posOf(j.child) : j.bone.localToWorld(j.initialLocalChildPosition.clone());
      legs.forEach(([u, l], i) => {
        if (own >= 0 && own !== i) return;
        const line = new THREE.Line3(posOf(u), posOf(l));
        const d = line.closestPointToPoint(tail, true, new THREE.Vector3()).distanceTo(tail);
        const r = own >= 0 ? d * 0.98 : Math.min(d * 0.95, line.distance() * 0.32);
        keep.push(collider(new VRMSpringBoneColliderShapeCapsule({ tail: u.worldToLocal(posOf(l)), radius: Math.max(0.005, r - j.settings.hitRadius) }), u));
      });
    }
    j.colliderGroups = [{ colliders: keep, name: 'leg' }, ...j.colliderGroups, { colliders: [ground, seat], name: 'floor' }];
    j.settings.dragForce = 0.55; // 早く落ち着くように
    // 親の向きが T ポーズからどれだけ変わったかを見るため、元の向きを覚える
    const soft = /bust|breast|mune|胸|乳/i.test(j.bone.name) ? 0 : skirt ? 0.6 : 0.8;
    list.push({ j, rest: j.bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert(), soft });
  }
  if (cloth) for (const j of [...springs.joints]) if (skirts.has(j.bone)) springs.deleteJoint(j);
  const DOWN = new THREE.Vector3(0, -1, 0), q = new THREE.Quaternion(), v = new THREE.Vector3();
  function step(n, seatY = null, floor = true) {
    ground.position.y = floor ? 0.004 - vrm.scene.position.y : -100;
    seat.position.y = seatY === null ? -100 : seatY + 0.004 - vrm.scene.position.y;
    for (let i = 0; i < n; i++) {
      for (const { j, rest, soft } of list) {
        v.copy(DOWN).applyQuaternion(j.bone.parent.getWorldQuaternion(q).multiply(rest)).negate().add(DOWN); // 今の「下」と、T ポーズのときの「下」の差
        const l = v.length();
        j.settings.gravityPower = l * soft * j.settings.stiffness;
        if (l > 1e-4) j.settings.gravityDir.copy(v).divideScalar(l);
      }
      springs.update(1 / 45);
    }
  }
  springs.reset();
  return { bones, skirts, legs, step, reset: () => springs.reset() };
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
    [`${s}UpperLeg`]: [`${j}足`], [`${s}LowerLeg`]: [`${j}ひざ`], [`${s}Foot`]: [`${j}足首`], [`${s}Toes`]: [`${j}つま先`],
  });
  // 指：親指０〜２、ほかは１〜３（数字は全角が標準。半角のモデルもある）
  const FW = '０１２３';
  const fingers = { Thumb: ['親指', 0], Index: ['人指', 1], Middle: ['中指', 1], Ring: ['薬指', 1], Little: ['小指', 1] };
  for (const [f, [jp, start]] of Object.entries(fingers)) {
    const parts = f === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal'];
    parts.forEach((part, i) => { MMD_BONES[`${s}${f}${part}`] = [`${j}${jp}${FW[start + i]}`, `${j}${jp}${start + i}`]; });
  }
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
  // 揺れもの：物理で動く剛体が付いたボーンと、その先
  const sway = new Set();
  for (const r of data.rigidBodies || []) {
    const b = r.type !== 0 && mesh.skeleton.bones[r.boneIndex];
    if (b) b.traverse((o) => sway.add(o));
  }
  const limbs = new Set(Object.values(map).filter(Boolean));
  for (const b of limbs) sway.delete(b); // 体の骨は、物理が付いていても体のうち
  root.updateMatrixWorld(true);
  const hanger = createSway(mesh, map);
  const poseTo = (bones, t = 1) => { // t：0＝T ポーズ 〜 1＝そのポーズ
    const Q = new Map();
    for (const [name, q] of Object.entries(foldBones(bones, (n) => !!map[n]))) {
      if (!map[name]) continue;
      if (t < 1) q.slerp(new THREE.Quaternion(), 1 - t);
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
  };

  return {
    kind,
    root,
    sway,
    /** 揺れものを、このポーズで落ち着く形にする（VRM の hang と同じ使い方） */
    hang: hanger && ((bones, { seat = null, live = false } = {}) => {
      if (live) {
        hanger.begin(true);
        hanger.step(3, { floor: 0, seat });
        return;
      }
      const N = 24;
      poseTo(bones, 0);
      hanger.begin(false);
      for (let i = 1; i <= N; i++) { // T ポーズから少しずつ動かす
        const t = i / N;
        poseTo(bones, t * t * (3 - 2 * t));
        hanger.begin(true);
        hanger.step(1, t > 0.7 ? { floor: 0, seat } : {});
      }
      hanger.step(24, { floor: 0, seat });
    }),
    info: { ...info, comment: (data.metadata.comment || '').trim(), modelName: data.metadata.modelName || '', missing },
    bone: (name) => map[name] || null,
    has: (name) => !!map[name],
    pose(bones) { poseTo(bones); },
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

// ---------- 表示を1つ作る ----------
/**
 * @param {{ canvas: HTMLCanvasElement, statusEl?: HTMLElement }} opts
 * 返すもの（API）は下の「外に見せる」を見る
 */
export function createFigureView({ canvas, statusEl = null }) {
  // ---------- 場面 ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const over = new THREE.Scene(); // いつも手前に重ねるもの（箱と円柱）
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  // 光が低いと床の影が長く伸びるので、影を計算する範囲は広めにとる
  sun.shadow.camera.left = -3.5; sun.shadow.camera.right = 3.5;
  sun.shadow.camera.top = 3.5; sun.shadow.camera.bottom = -3.5;
  sun.shadow.camera.near = 0.1; sun.shadow.camera.far = 10;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.01;
  scene.add(sun, sun.target);

  // 床（影だけ落とす）と、目安の円
  const shadowFloorMat = new THREE.ShadowMaterial({ opacity: 0.18 });
  const solidFloorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), shadowFloorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.565, 64), new THREE.MeshBasicMaterial({ color: 0x9a9aa0, transparent: true, opacity: 0.5 }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.001;
  scene.add(ring);

  // 椅子・本・傘など、ポーズと一緒に出す小物（figure-props.js）
  const things = createProps();
  scene.add(things.root);

  const shade = createAnimeShade(renderer); // アニメ調の色の計算と仕上げ（anime-shade.js）

  // ---------- 状態 ----------
  const V = {
    rig: null, model: '', loading: null,
    pose: 'stand', bones: null, vpd: null,
    skel: null, // このモデルの T ポーズでの骨の位置（組み込みのポーズを、体に合わせて解くのに使う）
    recipe: { jitter: 0, seed: 1 }, shift: [0, 0],
    props: [], // 今のポーズの小物（腰から見た位置）
    lens: 50, light: -40, lightHeight: 45,
    look: 'color', structure: false, visible: true, outline: true,
    quality: 'fast', controls: 'standard',
    box: new THREE.Box3(), center: new THREE.Vector3(), framed: false,
    active: false, dirty: true, interactive: true,
  };
  // ポーズを作る（関節の印をドラッグして骨を回す）
  const E = { on: false, sel: '', history: [], cb: null, drag: null, marks: new Map(), tips: new Map(), ik: true };
  const orig = new Map(); // メッシュ → 元のマテリアル
  const looks = {}; // 見せ方 → (元のマテリアル → 置きかえ)
  const markDirty = () => { V.dirty = true; };

  // ---------- モデル ----------
  async function loadModel(spec) {
    const key = typeof spec === 'string' ? (MODEL_URL[spec] ? spec : 'study') : spec.key;
    if (V.model === key && V.rig) return V.rig.info;
    if (V.loading && V.loading.key === key) return (await V.loading.p).info;
    const p = (async () => {
      setStatus('モデルを読み込み中…');
      if (typeof spec === 'string') return vrmRig(MODEL_URL[key], { key, kind: 'vrm', name: key, bundled: true });
      const f = await invoke('allow_model', { path: spec.path });
      if (f.kind === 'vpd' || f.kind === 'vrma') throw new Error('これはポーズ（VPD・VRMA）のファイルです');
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
      normalsKeep.clear();
      savedGroups.clear();
      rig.root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
        orig.set(o, o.material);
        // VRM（MToon）は自分の輪郭線を持っているので、重ねて描かない
        if (rig.kind === 'vrm') [].concat(o.material).forEach((m) => { m.userData.outlineParameters = { visible: false }; });
      });
      V.rig = rig;
      V.model = key;
      scene.add(rig.root);
      restHead();
      V.framed = false; // 新しいモデルは全身が入るように合わせ直す
      V.skel = measureSkeleton();
      measureTips();
      if (E.on) { if (!rig.has(E.sel)) E.sel = ''; buildMarks(); }
      if (V.vpd && rig.poseVpd) applyVpd(V.vpd);
      else applyPose(V.pose, Figure.POSE[V.pose] ? null : V.bones, V.props); // 組み込みのポーズは、新しい体に合わせて解き直す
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
  /** 同じ種からは、いつも同じ並びの乱数（モデルを替えて解き直しても、同じ形になるように） */
  const seeded = (n) => () => {
    n = (n + 0x6d2b79f5) | 0;
    let t = Math.imul(n ^ (n >>> 15), 1 | n);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** T ポーズでの骨の位置（床が y = 0） */
  function measureSkeleton() {
    const root = V.rig.root;
    root.position.set(0, 0, 0);
    V.rig.pose({});
    root.updateMatrixWorld(true);
    const floorY = bodyBox(root).min.y;
    const out = {};
    for (const n of Figure.BODY_BONES) {
      if (!V.rig.has(n)) continue;
      const p = bonePos(n);
      out[n] = [p.x, p.y - floorY, p.z];
    }
    return out;
  }

  // id は組み込みのポーズ・自分のポーズ（'my:…'）・作っている途中（'edit'）。bones を渡さなければ、組み込みのポーズを今のモデルに合わせて解く
  function applyPose(id, bones, props) {
    const known = Figure.POSE[id] || (bones && (id === 'edit' || String(id).startsWith(Figure.MY)));
    V.pose = known ? id : 'stand';
    if (!bones) {
      const r = Figure.solvePose(Figure.POSE[V.pose], { skel: V.skel || undefined, jitter: V.recipe.jitter, rng: seeded(V.recipe.seed) });
      V.bones = r.bones;
      V.props = r.props;
      V.shift = V.skel ? [-(V.skel.hips[0] + r.support[0]), -(V.skel.hips[2] + r.support[1])] : [0, 0]; // 重心の真下を、床の円の真ん中に
    } else {
      V.bones = bones;
      if (props) { // 渡されなければ、今の小物と立つ場所のまま
        const same = (k) => Math.abs(k / (V.skel ? PoseSolve.bodyOf(V.skel).kLeg : 1) - 1) < 0.01;
        V.props = props.map((p) => ({ ...p, set: p.kind === 'chair' && same(p.scale) })); // set：座面の高さが決まっている椅子（体の大きさが違うときは決め直す）
        V.shift = [0, 0];
      }
    }
    V.vpd = null;
    if (!V.rig) return;
    V.rig.root.position.set(V.shift[0], 0, V.shift[1]);
    V.rig.pose(V.bones);
    settle(Figure.POSE[V.pose] || {});
  }

  /** VPD のポーズ（PMX・PMD のモデルだけ） */
  function applyVpd(vpd) {
    V.vpd = vpd;
    V.shift = [0, 0];
    V.props = [];
    if (!V.rig || !V.rig.poseVpd) return false;
    V.rig.root.position.set(0, 0, 0);
    V.rig.poseVpd(vpd);
    settle({});
    return true;
  }

  /** 床に足（座るポーズなら腰）を着けて、揺れもの・小物・表示の範囲・骨組みを合わせる。live はドラッグの途中 */
  function settle(pose, follow = true, live = false) {
    const root = V.rig.root;
    root.updateMatrixWorld(true);
    const box = bodyBox(root);
    const chair = V.props.find((p) => p.kind === 'chair');
    let lift = -box.min.y;
    if (pose.air) lift += pose.air * 0.01;
    if (chair && chair.set) lift = Math.max(lift, (chair.size[1] * chair.scale) / 100 - thighHeight()); // 足を上げても、椅子に座ったまま
    root.position.y = lift;
    root.updateMatrixWorld(true);
    box.translate(new THREE.Vector3(0, lift, 0));
    if (chair && !chair.set) { // 椅子の高さは、ももの裏に合わせる
      chair.size = [chair.size[0], (thighHeight() * 100) / chair.scale, chair.size[2]];
      chair.set = true;
    }
    if (V.rig.hang && !V.vpd) {
      V.rig.hang(V.bones, { seat: chair ? seatBox(chair) : null, live });
      root.updateMatrixWorld(true);
    }
    const p = new THREE.Vector3();
    for (const b of V.rig.sway) box.expandByPoint(b.getWorldPosition(p)); // 長い髪やスカートの先も入れる
    placeThings();
    for (const o of things.meshes) box.expandByObject(o);
    const prevCenter = V.center.clone();
    V.box.copy(box);
    V.box.getCenter(V.center);
    updateStructure();
    E.dirty = true;
    if (!V.framed) frameAll();
    else if (follow) {
      // 見ている向きと寄り方はそのままに、体の中心が動いた分だけついていく
      const d = V.center.clone().sub(prevCenter);
      controls.target.add(d);
      camera.position.add(d);
      controls.update();
    }
    rt.scene = true;
    V.dirty = true;
  }

  /** 揺れもの（髪・スカートなど）の頂点の印。床の高さを決めるときは、これを除いて測る */
  const swayMasks = new WeakMap();
  function swayMask(o) {
    if (swayMasks.has(o)) return swayMasks.get(o);
    let mask = null;
    const { skinIndex: si, skinWeight: sw } = o.geometry.attributes;
    if (V.rig.cloth && V.rig.cloth.has(o)) { swayMasks.set(o, (mask = new Uint8Array(si.count).fill(1))); return mask; } // 形を計算する布は、まるごと除く
    const on = o.skeleton.bones.map((b) => V.rig.sway.has(b));
    if (si && sw && on.some(Boolean)) {
      mask = new Uint8Array(si.count);
      for (let i = 0; i < si.count; i++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (on[si.getComponent(i, k)]) w += sw.getComponent(i, k);
        if (w > 0.4) mask[i] = 1;
      }
    }
    swayMasks.set(o, mask);
    return mask;
  }
  /** 今のポーズの体の箱（揺れものは入れない）。クリックの当たりを取るための球も合わせる */
  function bodyBox(root) {
    const box = new THREE.Box3(), one = new THREE.Box3(), v = new THREE.Vector3();
    root.traverse((o) => {
      if (o.isSkinnedMesh) {
        const mask = swayMask(o), n = o.geometry.attributes.position.count;
        one.makeEmpty();
        for (let i = 0; i < n; i++) if (!mask || !mask[i]) one.expandByPoint(o.getVertexPosition(i, v));
        if (one.isEmpty()) one.expandByPoint(o.getVertexPosition(0, v));
        o.boundingBox = (o.boundingBox || new THREE.Box3()).copy(one);
        o.boundingSphere = one.getBoundingSphere(o.boundingSphere || new THREE.Sphere());
        o.boundingSphere.radius *= 1.3; // 揺れものの分のゆとり
        if (mask && mask.every(Boolean)) return; // 髪だけのメッシュなど
        box.union(one.applyMatrix4(o.matrixWorld));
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

  // 頭の向き：T ポーズのときの回転を覚えておき、今の回転との差から、頭の上と前を求める（アニメの顔の影・髪のつやで使う）
  const headRest = new THREE.Quaternion();
  let headLen = 0.1;
  function restHead() {
    const b = V.rig.bone('head');
    if (!b) return;
    V.rig.pose({});
    V.rig.root.updateMatrixWorld(true);
    b.getWorldQuaternion(headRest).invert();
    const n = bonePos('neck');
    headLen = n ? Math.min(0.16, Math.max(0.05, n.distanceTo(bonePos('head')))) : 0.09;
  }
  function headToShade() {
    const b = V.rig && V.rig.bone('head');
    if (!b) return;
    const q = b.getWorldQuaternion(new THREE.Quaternion()).multiply(headRest);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q), fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const r = Math.max(0.1, headLen * 1.25);
    shade.setHead(camera, bonePos('head').addScaledVector(up, r * 0.75), up, fwd, r);
  }

  /** ももの裏の高さ（椅子の座面が来る所） */
  const thighHeight = () => Math.min(bonePos('leftUpperLeg').y, bonePos('rightUpperLeg').y) - 0.07 * (V.skel ? PoseSolve.bodyOf(V.skel).kLeg : 1);
  /** 椅子の座面の高さと広がり（世界の座標） */
  function seatBox(c) {
    const hips = bonePos('hips'), k = c.scale / 100;
    const x = hips.x + c.at[0], z = hips.z + c.at[2], w = (c.size[0] * k) / 2, d = (c.size[2] * k) / 2;
    return { y: c.size[1] * k, x0: x - w, x1: x + w, z0: z - d, z1: z + d };
  }
  /** 小物を、今の体に合わせて置く。床に置く物は腰の真下の床から、持つ物は手から */
  function placeThings() {
    const hips = bonePos('hips');
    const fromHand = (side, at) => bonePos(`${side}Hand`).add(new THREE.Vector3(...at).applyQuaternion(worldQ(`${side}Hand`))).toArray();
    things.place(!hips ? [] : V.props.filter((p) => !p.hand || bonePos(`${p.hand}Hand`)).map((p) => (p.hand
      ? { ...p, at: fromHand(p.hand, p.at), q: worldQ(`${p.hand}Hand`).multiply(new THREE.Quaternion(...p.q)).toArray(), to: p.to && fromHand(p.toHand, p.to) }
      : { ...p, at: [hips.x + p.at[0], p.at[1], hips.z + p.at[2]] })));
    dressThings();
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

  // レイトレーシングの粘土用：色を白にして透明な部分（アルファ）だけ残したテクスチャ
  const whiteTex = new Map();
  function alphaTexture(tex) {
    if (!tex || !tex.image) return null;
    if (whiteTex.has(tex)) return whiteTex.get(tex);
    let out = null;
    try {
      const img = tex.image;
      const w = img.width, h = img.height;
      const c = document.createElement('canvas');
      const s = Math.min(1, 1024 / Math.max(w, h));
      c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = 255; }
      g.putImageData(d, 0, 0);
      out = new THREE.CanvasTexture(c);
      out.colorSpace = THREE.SRGBColorSpace;
      out.flipY = tex.flipY;
      out.wrapS = tex.wrapS; out.wrapT = tex.wrapT;
      out.repeat.copy(tex.repeat); out.offset.copy(tex.offset);
    } catch (_) { out = null; }
    whiteTex.set(tex, out);
    return out;
  }

  // VRM（MToon）の輪郭線は、体を包む裏向きの殻。ふつうの描画では線に見えるが、光の計算では体を覆ってしまう
  const isOutlineShell = (m) => !!m.isOutline || /\(Outline\)/.test(m.name || '');
  const isOverlayPart = (m) => m.transparent && /Highlight|EyeIris|FaceBrow|Eyeline/i.test(m.name || '');
  const CLAY = 0xd9d6d0;

  // ---------- アニメ（ゲーム風）の描き方 ----------
  // MToon（VRM で標準のアニメ調の描き方）を土台に、色の計算を anime-shade.js のものに差しかえる。
  // PMX・PMD は MMD の材質を MToon に置きかえてから同じ計算にする（影色はモデルのトゥーンテクスチャの色も混ぜる）。
  // どのモデルも、顔には髪や体の影を落とさない（アニメの顔の影は落ち影ではない。前髪の影だけ別に付ける）。
  // 半角カナ・全角英字の名前もそろえて見る
  const nameOf = (m) => String(m.name || '').normalize('NFKC');
  const isFacePart = (m) => /顔|face|kao|頬|目|瞳|白目|まつ|睫|眉|eye|brow|lash|mouth|口|歯|舌|tooth|teeth|tongue|ハイライト|highlight|白め|表情|ほっぺ|cheek|iris|pupil/i.test(nameOf(m));
  const isHairPart = (m) => /髪|hair|kami|おさげ|ponytail|bangs/i.test(nameOf(m)) && !/band|clip|ribbon|pin|リボン|飾り|ピン|ゴム/i.test(nameOf(m)) && !isFacePart(m);
  // 顔の肌（目・口・眉などの部品は除く）
  const isFaceSkin = (m) => isFacePart(m) && !/eye|目|瞳|lash|まつ|睫|brow|眉|mouth|口|teeth|tooth|歯|tongue|舌|highlight|ハイライト|白め|表情|iris|pupil/i.test(nameOf(m));

  /** 材質の種類（つやと影の色の決め方が変わる） */
  function kindOf(m) {
    const n = nameOf(m);
    if (/mouth|口|歯|舌|tooth|teeth|tongue/i.test(n)) return KIND.face;
    if (isFacePart(m)) return isFaceSkin(m) ? KIND.face : KIND.eye;
    if (isHairPart(m)) return KIND.hair;
    if (/metal|gold|silver|buckle|chain|armou?r|金属|金具|鎧|鎖|メタル/i.test(n)) return KIND.metal;
    if (/shoe|boot|leather|enamel|latex|belt|靴|ブーツ|革|皮|エナメル|ベルト/i.test(n)) return KIND.leather;
    if (/skin|肌|body|体|からだ|素体/i.test(n)) return KIND.skin;
    return KIND.cloth;
  }

  /** MMD のトゥーンテクスチャ（上が明るい側・下が影の側）から影色を取る。白いだけなら null */
  const toonShadeCache = new Map();
  function toonShade(tex) {
    if (!tex || !tex.image || !tex.image.width) return null;
    if (toonShadeCache.has(tex)) return toonShadeCache.get(tex);
    let out = null;
    try {
      const img = tex.image;
      const c = document.createElement('canvas');
      c.width = 1; c.height = 8;
      const g = c.getContext('2d');
      if (img.data && img.width) {
        // TGA など、ピクセルの配列で来たもの
        const d = new ImageData(new Uint8ClampedArray(img.data.buffer ? img.data : img.data), img.width, img.height);
        const cc = document.createElement('canvas'); cc.width = img.width; cc.height = img.height;
        cc.getContext('2d').putImageData(d, 0, 0);
        g.drawImage(cc, 0, 0, 1, 8);
      } else g.drawImage(img, 0, 0, 1, 8);
      const p = g.getImageData(0, 6, 1, 1).data; // 下の方（影の側）
      const col = new THREE.Color().setRGB(p[0] / 255, p[1] / 255, p[2] / 255, THREE.SRGBColorSpace);
      if (Math.min(col.r, col.g, col.b) < 0.95) out = col;
    } catch (_) { out = null; }
    toonShadeCache.set(tex, out);
    return out;
  }

  const LINE_W = { [KIND.face]: 0.75, [KIND.hair]: 0.85, [KIND.skin]: 0.9 }; // 輪郭線の太さの倍率
  function makeAnime(m) {
    const kind = kindOf(m);
    const line = LINE_W[kind] || 1;
    if (m.isMToonMaterial) {
      const mat = m.clone();
      if (kind === KIND.hair || kind === KIND.eye) mat.matcapTexture = null; // つやはこちらで付ける
      // VRM の髪は輪郭線が無いことが多いので足す
      mat.userData.animeEdge = kind === KIND.hair && !m.isOutline && m.outlineWidthMode === 'none' && !m.transparent;
      return shade.patch(mat, kind, { line });
    }
    const edge = (m.userData && m.userData.outlineParameters) || {};
    const base = m.diffuse && m.diffuse.isColor ? m.diffuse.clone() : m.color && m.color.isColor ? m.color.clone() : new THREE.Color(1, 1, 1);
    const mat = new MToonMaterial({
      color: base, map: m.map || null,
      transparent: !!m.transparent, opacity: m.opacity ?? 1, alphaTest: m.alphaTest || 0,
      side: m.side, depthWrite: m.depthWrite,
      matcapTexture: m.matcap && m.matcapCombine === THREE.AddOperation ? m.matcap : null,
      outlineWidthMode: 'screenCoordinates', outlineWidthFactor: 0.001,
    });
    mat.name = m.name;
    mat.userData.animeEdge = edge.visible !== false;
    mat.userData.animeLine = line * Math.min(1.4, Math.max(0.6, (edge.thickness || 0.003) / 0.003));
    const toon = toonShade(m.gradientMap);
    if (toon) mat.userData.animeToon = toon.toArray();
    return shade.patch(mat, kind, { toon });
  }
  /** 輪郭線（裏向きに少し太らせた殻） */
  function makeAnimeOutline(mat) {
    const o = mat.clone();
    o.name = mat.name + ' (Outline)';
    o.isOutline = true;
    o.outlineWidthMode = 'screenCoordinates';
    o.outlineWidthFactor = 0.001;
    o.side = THREE.BackSide;
    const kind = kindOf(mat);
    return shade.patch(o, kind, { line: mat.userData.animeLine || LINE_W[kind] || 1 });
  }

  function makeLook(kind, m) {
    if (kind === 'anime') return makeAnime(m);
    const common = { map: m.map || null, transparent: !!m.transparent, alphaTest: m.alphaTest || 0, side: m.side, depthWrite: m.depthWrite };
    let mat;
    if (kind === 'pt-color' || kind === 'pt-clay') {
      // レイトレーシング：元の色とテクスチャ（粘土なら白に、形の切り抜きだけ残す）で、つやの少ない物として計算する。
      // 透明な部分は「半分より薄ければ無い」として切り抜く（髪の毛のように何枚も重なると、半透明のままでは黒くなる）
      const cut = !!m.map && (m.transparent || m.alphaTest > 0);
      const clay = kind === 'pt-clay';
      mat = new THREE.MeshStandardMaterial({
        map: clay ? (cut ? alphaTexture(m.map) : null) : (m.map || null),
        color: clay ? CLAY : m.color && m.color.isColor ? m.color.clone() : new THREE.Color(1, 1, 1),
        side: m.side, roughness: clay ? 0.9 : 0.75, metalness: 0,
        transparent: false, alphaTest: cut ? Math.max(0.35, m.alphaTest || 0) : 0,
      });
      const hide = (m.opacity ?? 1) <= 0.01 || m.visible === false || isOutlineShell(m) || (clay && isOverlayPart(m));
      if (hide) mat.userData.ptSkip = true; // 光の計算に渡さない
      return mat;
    }
    if (kind === 'clay') mat = new THREE.MeshStandardMaterial({ ...common, color: CLAY, roughness: 0.9, metalness: 0 });
    else if (kind === 'toon') mat = new THREE.MeshToonMaterial({ ...common, color: 0xe9e6e0, gradientMap: toonGradient() });
    else mat = new THREE.MeshBasicMaterial({ ...common, color: 0x33363d });
    // 目のハイライトなど、重ねて描く小さな部品は消す（白い四角に見えるため）
    if (isOverlayPart(m) || isOutlineShell(m)) mat.visible = false;
    // 輪郭線：2階調はアニメ調の細い線、粘土とシルエットはなし
    mat.userData.outlineParameters = kind === 'toon' ? { thickness: 0.003, color: [0.12, 0.12, 0.14], alpha: 1 } : { visible: false };
    return alphaOnly(mat);
  }

  /** 今の見せ方と画質で、どのマテリアルを使うか */
  const animeQ = () => V.quality === 'anime' || V.quality === 'soft';
  const animeOn = () => animeQ() && V.look === 'color';
  const lookKey = () => (rtUsable() ? `pt-${V.look}` : animeOn() ? 'anime' : V.look);
  const savedGroups = new Map(); // アニメの輪郭線のために足した分を戻すため、元の三角形の分け方を覚える

  // 顔の影を整える：顔の肌の向き（法線）を、頭の中の点から外へ向く球の向きに寄せる。
  // そのままだと目・鼻・口のまわりの細かい凹凸で影がまだらになる。球に寄せると、アニメの顔のように大きな形の影になる
  const normalsKeep = new Map(); // メッシュ → { orig, anime }
  function boneBindPos(o, bone, re) {
    if (!o.skeleton) return null;
    let i = o.skeleton.bones.indexOf(bone);
    // VRM は表に出すボーン（正規化）と、メッシュが使うボーンが別。名前で探す
    if (i < 0) i = o.skeleton.bones.findIndex((b) => re.test(b.name || ''));
    if (i < 0) return null;
    return new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(o.skeleton.boneInverses[i]).invert());
  }
  function animeNormals(o, base) {
    if (normalsKeep.has(o)) return normalsKeep.get(o).anime;
    const g = o.geometry;
    const nor = g.attributes.normal, pos = g.attributes.position;
    let anime = null;
    const mats = [].concat(base);
    const head = V.rig.bone('head'), neck = V.rig.bone('neck');
    if (nor && o.isSkinnedMesh && mats.some(isFaceSkin)) {
      const hp = boneBindPos(o, head, /(^|_)head$|^頭$/i), np = boneBindPos(o, neck, /(^|_)neck$|^首$/i);
      if (hp) {
        const up = np ? hp.clone().sub(np) : new THREE.Vector3(0, 0.08, 0);
        const len = Math.max(1e-4, up.length());
        const center = hp.clone().add(up.multiplyScalar(1.05)); // 頭の真ん中あたり（首の長さくらい上）
        const total = g.index ? g.index.count : pos.count;
        const groups = g.groups.length ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
        anime = nor.clone();
        const done = new Uint8Array(pos.count);
        const p = new THREE.Vector3(), n = new THREE.Vector3(), sn = new THREE.Vector3();
        for (const gr of groups) {
          const m = Array.isArray(base) ? base[gr.materialIndex] : base;
          if (!m || !isFaceSkin(m)) continue;
          const end = Math.min(total, gr.start + gr.count);
          for (let k = gr.start; k < end; k++) {
            const v = g.index ? g.index.getX(k) : k;
            if (done[v]) continue;
            done[v] = 1;
            p.fromBufferAttribute(pos, v);
            n.fromBufferAttribute(nor, v);
            sn.copy(p).sub(center);
            if (sn.length() > len * 4) continue; // 頭から遠い点（分け方が違うモデル）はそのまま
            sn.normalize();
            n.lerp(sn, 0.75).normalize();
            anime.setXYZ(v, n.x, n.y, n.z);
          }
        }
      }
    }
    normalsKeep.set(o, { orig: nor, anime });
    return anime;
  }

  /** PMX・PMD に MToon の輪郭線を足す（材質ごとに、同じ三角形を輪郭線の材質でもう一度描く） */
  function addAnimeOutlines(o, cache) {
    const g = o.geometry;
    const mats = [].concat(o.material);
    const total = g.index ? g.index.count : g.attributes.position.count;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
    const extra = [];
    groups.forEach((gr) => {
      const mat = mats[gr.materialIndex];
      if (!mat || !mat.userData.animeEdge || mat.transparent && mat.opacity < 0.9) return;
      const key = 'outline:' + mat.uuid;
      if (!cache.has(key)) cache.set(key, makeAnimeOutline(mat));
      extra.push({ start: gr.start, count: gr.count, mat: cache.get(key) });
    });
    if (!extra.length) return;
    savedGroups.set(o, g.groups.map((x) => ({ ...x })));
    if (!g.groups.length) g.addGroup(0, total, 0);
    for (const e of extra) {
      mats.push(e.mat);
      g.addGroup(e.start, e.count, mats.length - 1);
    }
    o.material = mats;
  }
  function setAnimeOutlineVisible() {
    const c = looks.anime;
    if (!c) return;
    // 足した輪郭線も、VRM の作者の輪郭線（の写し）も、輪郭線のチェックに合わせる
    c.forEach((mat) => { if (mat.isOutline) mat.visible = V.outline; });
  }

  /** 1つのメッシュ（元の材質は base）を、見せ方 kind の材質に替える */
  function dress(o, base, kind) {
    if (savedGroups.has(o)) { o.geometry.groups = savedGroups.get(o).map((g) => ({ ...g })); savedGroups.delete(o); }
    if (kind === 'color') { o.material = base; return; }
    const cache = (looks[kind] = looks[kind] || new Map());
    const conv = (m) => {
      if (!cache.has(m)) cache.set(m, makeLook(kind, m));
      return cache.get(m);
    };
    o.material = Array.isArray(base) ? base.map(conv) : conv(base);
    if (kind === 'anime') addAnimeOutlines(o, cache); // VRM の服などは、作者の輪郭線がもう付いている
  }
  /** 椅子や小物も、体と同じ見せ方にする */
  function dressThings() {
    const kind = lookKey();
    for (const o of things.meshes) {
      if (!o.userData.base) o.userData.base = o.material;
      dress(o, o.userData.base, kind);
    }
    setAnimeOutlineVisible();
  }

  function applyLook() {
    if (!V.rig) return;
    const kind = lookKey();
    V.rig.root.traverse((o) => {
      if (!o.isMesh || !orig.has(o)) return;
      const base = orig.get(o);
      // 顔の向き（法線）：アニメの色つきだけ整えたものを使う
      const an = kind === 'anime' ? animeNormals(o, base) : null;
      const keep = normalsKeep.get(o);
      if (keep) o.geometry.setAttribute('normal', an || keep.orig);
      dress(o, base, kind);
    });
    dressThings();
    const sil = V.look === 'silhouette';
    floor.visible = !sil;
    ring.visible = !sil && !rtUsable();
    floor.material = rtUsable() ? solidFloorMat : shadowFloorMat;
    rt.scene = true;
    V.dirty = true;
  }

  // ---------- 骨組み（答え合わせで重ねる箱と円柱） ----------
  const structure = new THREE.Group();
  structure.visible = false;
  over.add(structure);
  const SEG = [
    ['leftUpperArm', 'leftLowerArm', 0.036], ['leftLowerArm', 'leftHand', 0.028],
    ['rightUpperArm', 'rightLowerArm', 0.036], ['rightLowerArm', 'rightHand', 0.028],
    ['leftUpperLeg', 'leftLowerLeg', 0.06], ['leftLowerLeg', 'leftFoot', 0.04],
    ['rightUpperLeg', 'rightLowerLeg', 0.06], ['rightLowerLeg', 'rightFoot', 0.04],
    ['neck', 'head', 0.032],
  ];
  const lineMat = new THREE.LineBasicMaterial({ color: 0xe0463a, transparent: true, opacity: 0.95, depthTest: false, toneMapped: false });
  const faceMat = new THREE.MeshBasicMaterial({ color: 0xe0463a, transparent: true, opacity: 0.12, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const backMat = new THREE.LineBasicMaterial({ color: 0xe0463a, transparent: true, opacity: 0.3, depthTest: false, toneMapped: false });

  function wireOf(geo) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo, faceMat));
    g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 1), lineMat));
    return g;
  }
  // 円柱：薄い面＋両端の楕円（向きがわかるように）＋縦の線4本
  const cylinders = SEG.map(([, , r]) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r, 1, 16, 1, true), faceMat));
    const rr = (y) => r * (y > 0 ? 0.85 : 1); // 根元（下側 = -0.5）を太く
    for (const y of [0.5, -0.5]) {
      g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
        Array.from({ length: 24 }, (_, i) => new THREE.Vector3(Math.cos(i / 24 * Math.PI * 2) * rr(y), y, Math.sin(i / 24 * Math.PI * 2) * rr(y))),
      ), lineMat));
    }
    const pts = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * rr(-0.5), -0.5, Math.sin(a) * rr(-0.5)), new THREE.Vector3(Math.cos(a) * rr(0.5), 0.5, Math.sin(a) * rr(0.5)));
    }
    g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
    structure.add(g);
    return g;
  });
  const chestBox = wireOf(new THREE.BoxGeometry(1, 1, 1));
  const pelvisBox = wireOf(new THREE.BoxGeometry(1, 1, 1));
  const headBall = (() => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), faceMat));
    const circle = (axis) => {
      const pts = Array.from({ length: 48 }, (_, i) => {
        const a = (i / 48) * Math.PI * 2;
        return axis === 'x' ? new THREE.Vector3(0, Math.cos(a), Math.sin(a)) : axis === 'y' ? new THREE.Vector3(Math.cos(a), 0, Math.sin(a)) : new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
      });
      return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), lineMat);
    };
    g.add(circle('x'), circle('y'), circle('z'));
    return g;
  })();
  const spineLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 5 }, () => new THREE.Vector3())), lineMat);
  const plumb = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), backMat);
  structure.add(chestBox, pelvisBox, headBall, spineLine, plumb);

  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), tmpV = new THREE.Vector3();

  function updateStructure() {
    structure.visible = V.structure && !!V.rig;
    if (!structure.visible) return;
    SEG.forEach(([a, b], i) => {
      const pa = bonePos(a, _a), pb = bonePos(b, _b);
      const g = cylinders[i];
      if (!pa || !pb) { g.visible = false; return; }
      g.visible = true;
      g.position.copy(pa).add(pb).multiplyScalar(0.5);
      g.quaternion.setFromUnitVectors(_up, tmpV.copy(pb).sub(pa).normalize());
      g.scale.set(1, pa.distanceTo(pb), 1);
    });
    const rig = V.rig;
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
      chestBox.quaternion.copy(_q);
      chestBox.scale.set(w, neck.distanceTo(chestP) * 1.15, w * 0.6);
      chestBox.position.copy(neck).add(chestP).multiplyScalar(0.5);
    }
    rig.bone('hips').getWorldQuaternion(_q);
    const pw = lu.distanceTo(ru) * 1.75;
    pelvisBox.quaternion.copy(_q);
    pelvisBox.scale.set(pw, pw * 0.6, pw * 0.62);
    pelvisBox.position.copy(hips).add(lu).add(ru).multiplyScalar(1 / 3);
    rig.bone('head').getWorldQuaternion(_q);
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

  // ---------- カメラと操作 ----------
  // three.js の OrbitControls（ふつうの 3D ビューアと同じ動き：回す・動かす・寄る、なめらかに止まる）
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.14;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = true;
  controls.rotateSpeed = 0.8;
  controls.minDistance = 0.15;
  controls.maxDistance = 20;
  controls.minPolarAngle = 0.02;
  controls.maxPolarAngle = Math.PI - 0.02;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  const MOUSE = { rotate: THREE.MOUSE.ROTATE, pan: THREE.MOUSE.PAN, dolly: THREE.MOUSE.DOLLY };
  canvas.tabIndex = 0; // キーボードの操作を受けるため

  function setControls(id) {
    V.controls = Figure.CONTROLS[id] ? id : 'standard';
    const b = Figure.controlsOf(V.controls).buttons;
    const m = (x) => (x ? MOUSE[x] : -1);
    controls.mouseButtons = { LEFT: m(b.left), MIDDLE: m(b.middle), RIGHT: m(b.right) };
    baseLeft = controls.mouseButtons.LEFT;
  }
  let baseLeft = THREE.MOUSE.ROTATE;

  function size() {
    const r = canvas.parentElement.getBoundingClientRect();
    return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
  }

  /** 全身（椅子も含む）がちょうど入る距離 */
  function fitDistance() {
    const { w, h } = size();
    const vfov = Figure.lensFov(V.lens) * DEG;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * (w / h));
    // モデルがまだ無いときは、ふつうの背の高さで考える
    const empty = V.box.isEmpty();
    const bh = empty ? 1.6 : Math.max(0.6, V.box.max.y - V.box.min.y);
    const bw = empty ? 0.6 : Math.max(0.4, Math.hypot(V.box.max.x - V.box.min.x, V.box.max.z - V.box.min.z));
    return Math.max((bh * 0.56) / Math.tan(vfov / 2), (bw * 0.56) / Math.tan(hfov / 2)) + bw * 0.3;
  }

  /** 今のカメラの向き（体の中心から見て） */
  function angles() {
    const off = camera.position.clone().sub(controls.target);
    const len = Math.max(1e-6, off.length());
    return {
      yaw: Math.round(Math.atan2(off.x, off.z) / DEG),
      pitch: Math.round(Math.asin(Math.max(-1, Math.min(1, off.y / len))) / DEG),
      dist: len,
    };
  }

  /** カメラを置く（中心は体の中心。yaw・pitch は度、zoom は全身が入る距離に対する倍率） */
  function place(yaw, pitch, zoom = 1) {
    const dist = fitDistance() / Math.max(0.2, zoom);
    const y = yaw * DEG, p = Math.max(-88, Math.min(88, pitch)) * DEG;
    controls.target.copy(V.center);
    camera.position.set(
      V.center.x + dist * Math.cos(p) * Math.sin(y),
      V.center.y + dist * Math.sin(p),
      V.center.z + dist * Math.cos(p) * Math.cos(y),
    );
    controls.update();
    V.framed = true;
    camChanged();
  }
  /** 向きはそのままで、全身が入るように戻す */
  function frameAll() {
    const a = V.framed ? angles() : { yaw: 25, pitch: 8 };
    place(a.yaw, a.pitch, 1);
  }

  function setLens(mm) {
    const old = V.lens;
    V.lens = Figure.LENSES.includes(Number(mm)) ? Number(mm) : 50;
    if (old === V.lens || !V.framed) return;
    // レンズを替えても、体の写る大きさはそのまま（近づく・離れる）
    const k = Math.tan((Figure.lensFov(old) * DEG) / 2) / Math.tan((Figure.lensFov(V.lens) * DEG) / 2);
    const off = camera.position.clone().sub(controls.target).multiplyScalar(k);
    camera.position.copy(controls.target).add(off);
    controls.update();
    camChanged();
  }

  function updateProjection() {
    const { w, h } = size();
    camera.fov = Figure.lensFov(V.lens);
    camera.aspect = w / h;
    const dist = camera.position.distanceTo(controls.target);
    camera.near = Math.max(0.01, dist * 0.02);
    camera.far = dist + 30;
    camera.updateProjectionMatrix();
    // 光：カメラから見た向き（0＝カメラの真後ろから、＋＝カメラの右から、±180＝逆光）と高さ
    const la = (angles().yaw + V.light) * DEG;
    const lh = V.lightHeight * DEG;
    const c = V.center;
    sun.position.set(c.x + Math.sin(la) * Math.cos(lh) * 3.5, c.y + Math.sin(lh) * 3.5, c.z + Math.cos(la) * Math.cos(lh) * 3.5);
    sun.target.position.copy(c);
    sun.target.updateMatrixWorld();
  }

  let changeCb = null, lastEmit = 0, emitT = null;
  function camChanged() {
    rt.cam = true;
    V.dirty = true;
    if (!changeCb) return;
    // 知らせるのは間をあけて（最後の動きも必ず知らせる）
    const now = performance.now();
    clearTimeout(emitT);
    if (now - lastEmit > 60) { lastEmit = now; changeCb(view()); }
    else emitT = setTimeout(() => { lastEmit = performance.now(); changeCb(view()); }, 80);
  }
  controls.addEventListener('change', camChanged);
  controls.addEventListener('end', () => { if (changeCb) changeCb(view()); });

  function view() {
    const a = angles();
    const fit = fitDistance();
    return { yaw: a.yaw, pitch: a.pitch, lens: V.lens, light: V.light, zoom: Math.round((fit / a.dist) * 100) / 100 };
  }

  // Alt＋左ドラッグで光を回す。ペン向けでは Ctrl＋ドラッグで寄る
  let lightDrag = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    if (!V.interactive) return;
    if (e.button === 0 && e.altKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      lightDrag = { x: e.clientX, y: e.clientY, light: V.light, h: V.lightHeight };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button === 0 && Figure.controlsOf(V.controls).ctrlDolly && (e.ctrlKey || e.metaKey)) controls.mouseButtons.LEFT = THREE.MOUSE.DOLLY;
    else controls.mouseButtons.LEFT = baseLeft;
  }, { capture: true });
  canvas.addEventListener('pointermove', (e) => {
    if (!lightDrag) return;
    V.light = Math.round(((lightDrag.light - (e.clientX - lightDrag.x) * 0.5 + 540) % 360) - 180);
    V.lightHeight = Math.max(5, Math.min(85, Math.round(lightDrag.h - (e.clientY - lightDrag.y) * 0.3)));
    V.dirty = true;
    rt.light = true;
    if (changeCb) changeCb(view());
  });
  const endLight = () => { if (lightDrag) { lightDrag = null; if (lightCb) lightCb({ light: V.light, lightHeight: V.lightHeight }); } };
  canvas.addEventListener('pointerup', endLight);
  canvas.addEventListener('pointercancel', endLight);
  let lightCb = null;

  // ダブルクリック：そこを回す中心にする
  const raycaster = new THREE.Raycaster();
  canvas.addEventListener('dblclick', (e) => {
    if (!V.interactive || !V.rig) return;
    const r = canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(p, camera);
    const meshes = [];
    V.rig.root.traverse((o) => { if (o.isMesh && o.visible) meshes.push(o); });
    const hit = raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return;
    const d = hit.point.clone().sub(controls.target);
    controls.target.add(d);
    camera.position.add(d);
    controls.update();
    camChanged();
  });

  // ---------- ポーズを作る ----------
  // 関節の印は骨の「先」に置く（ひじの印 = 二の腕、手首の印 = 前腕）。印をドラッグすると、その骨が根元を中心に回って先がマウスについてくる。
  // ねじりやこまかい角度は、外（タブ）のつまみで変える。腰の印は選ぶだけ（腰を回すと全身が回るので、つまみで）
  const layer = document.createElement('div');
  layer.className = 'f3d-joints';
  layer.hidden = true;
  canvas.parentElement.appendChild(layer);
  const qOf = (r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG, 'XYZ'));
  const degOf = (q) => { const e = new THREE.Euler().setFromQuaternion(q, 'XYZ'); return [e.x, e.y, e.z].map((v) => Figure.wrapDeg(v / DEG)); };
  const sideOf = (n) => (/^left/.test(n) ? 'left' : /^right/.test(n) ? 'right' : '');
  const editable = () => (V.rig ? Figure.BODY_BONES.filter((n) => V.rig.has(n)) : []);

  /** 骨の世界での向き（T ポーズからの回転。腰から順に回転をかけたもの） */
  function worldQ(name) {
    const chain = [];
    for (let n = name; n; n = Figure.BONE_PARENT[n]) chain.unshift(n);
    const q = new THREE.Quaternion();
    for (const n of chain) if (V.bones && V.bones[n]) q.multiply(qOf(V.bones[n]));
    return q;
  }
  /** 骨の先にあるボーン（モデルに無いものは飛ばす）。体の真ん中の骨なら真ん中の子を選ぶ */
  function tipChild(name) {
    const kids = (n) => Figure.BONE_NAMES.filter((c) => Figure.BONE_PARENT[c] === n);
    let queue = kids(name);
    while (queue.length) {
      const pref = sideOf(name) ? queue : [...queue.filter((c) => !sideOf(c)), ...queue.filter((c) => sideOf(c))];
      const hit = pref.find((c) => V.rig.has(c));
      if (hit && (sideOf(name) || !sideOf(hit))) return hit;
      queue = pref.flatMap(kids);
    }
    return null;
  }
  /** 先のボーンが無い骨（頭・手・足先）の先の位置を、T ポーズで測っておく（骨の向きについていく向きと長さ） */
  function measureTips() {
    E.tips.clear();
    const rig = V.rig;
    rig.root.position.set(0, 0, 0);
    rig.pose({});
    rig.root.updateMatrixWorld(true);
    const P = (n) => (rig.has(n) ? rig.bone(n).getWorldPosition(new THREE.Vector3()) : null);
    const legLen = ['leftUpperLeg', 'leftLowerLeg', 'leftFoot'].map(P);
    const s = legLen.every(Boolean) ? Math.max(0.3, (legLen[0].distanceTo(legLen[1]) + legLen[1].distanceTo(legLen[2])) / 0.8) : 1;
    for (const n of editable()) {
      if (n === 'hips' || tipChild(n)) continue;
      let dir = null, len = 0;
      if (n === 'head') { dir = new THREE.Vector3(0, 1, 0); len = 0.17 * s; }
      else if (/Hand$/.test(n)) { const a = P(n.replace('Hand', 'LowerArm')); dir = a ? P(n).sub(a).normalize() : new THREE.Vector3(sideOf(n) === 'left' ? 1 : -1, 0, 0); len = 0.09 * s; }
      else if (/Foot$/.test(n)) { dir = new THREE.Vector3(0, -0.45, 1).normalize(); len = 0.13 * s; }
      else if (/Toes$/.test(n)) { dir = new THREE.Vector3(0, 0, 1); len = 0.05 * s; }
      else continue;
      const q = rig.bone(n).getWorldQuaternion(new THREE.Quaternion()).invert();
      E.tips.set(n, { dir: dir.applyQuaternion(q), len });
    }
  }
  /** 骨の先の位置（印を置くところ） */
  function tipPos(name) {
    if (name === 'hips') return bonePos('hips');
    const c = tipChild(name);
    if (c) return bonePos(c);
    const t = E.tips.get(name);
    const b = V.rig.bone(name);
    if (!t || !b) return null;
    const d = t.dir.clone().applyQuaternion(b.getWorldQuaternion(new THREE.Quaternion()));
    return b.getWorldPosition(new THREE.Vector3()).addScaledVector(d, t.len);
  }

  function buildMarks() {
    layer.textContent = '';
    E.marks.clear();
    for (const n of editable()) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'f3d-joint' + (sideOf(n) ? ` ${sideOf(n)}` : ' center');
      const label = Figure.jointInfo(n).label;
      el.title = n === 'hips' ? `${label}（つまみで回す）`
        : /Lower(Arm|Leg)$/.test(n) ? `${label}：ドラッグで動かす（${/Arm/.test(n) ? '手首' : '足首'}の印。腕・脚ごと動かすのは「手首・足首で〜」をオンに）`
          : `${label}：ドラッグで動かす`;
      el.dataset.bone = n;
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        select(n);
        if (n === 'hips') return;
        checkpoint();
        E.drag = { name: n, moved: false };
        try { el.setPointerCapture(e.pointerId); } catch (_) { /* ペンが離れた後など */ }
        canvas.focus({ preventScroll: true });
      });
      el.addEventListener('pointermove', (e) => { if (E.drag && E.drag.name === n) dragTo(n, e.clientX, e.clientY); });
      const end = () => {
        if (!E.drag) return;
        const { moved } = E.drag;
        E.drag = null;
        if (moved) repose(); // 床に着け直す
        else E.history.pop();
        emit();
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('dblclick', (e) => e.stopPropagation());
      layer.appendChild(el);
      E.marks.set(n, el);
    }
    E.dirty = true;
  }
  const v3 = new THREE.Vector3();
  function placeMarks() {
    if (!V.rig) return;
    if (E.marks.size === 0) buildMarks();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    for (const [n, el] of E.marks) {
      const p = tipPos(n);
      if (!p) { el.hidden = true; continue; }
      v3.copy(p).project(camera);
      el.hidden = v3.z > 1 || !V.visible;
      el.style.transform = `translate(${((v3.x + 1) / 2) * w}px, ${((1 - v3.y) / 2) * h}px)`;
      el.classList.toggle('sel', n === E.sel);
    }
  }

  /** 手首・足首の印（前腕・すねの先）なら、腕・脚ごと動かせる（IK） */
  const ikLimb = (name) => (E.ik && /^(left|right)Lower(Arm|Leg)$/.test(name) && V.rig.has(Figure.BONE_PARENT[name]) ? Figure.BONE_PARENT[name] : null);

  /** 骨 name を根元を中心に回して、先が T（世界の位置）を向くようにする。床に着け直しはしない */
  function aim(name, T) {
    const piv = bonePos(name), end = tipPos(name);
    if (!piv || !end) return;
    const a = end.sub(piv), b = T.clone().sub(piv);
    if (a.lengthSq() < 1e-10 || b.lengthSq() < 1e-10) return;
    const dq = new THREE.Quaternion().setFromUnitVectors(a.normalize(), b.normalize());
    const Wp = worldQ(Figure.BONE_PARENT[name]);
    const q = Wp.clone().invert().multiply(dq).multiply(Wp).multiply(qOf((V.bones && V.bones[name]) || [0, 0, 0]));
    V.bones = Figure.cleanBones({ ...(V.bones || {}), [name]: degOf(q) });
    V.rig.pose(V.bones);
    V.rig.root.updateMatrixWorld(true);
  }

  /**
   * 2本の骨（上腕と前腕・太ももとすね）で、先（手首・足首）を T に届かせる。
   * ひじ・ひざは今曲がっている向きのまま。のびきっているときは、ひじは後ろ・ひざは前に曲げる
   */
  function reach(upper, lower, T) {
    const S = bonePos(upper), M = bonePos(lower), W = tipPos(lower);
    if (!S || !M || !W) return;
    const a = S.distanceTo(M), b = M.distanceTo(W);
    if (a < 1e-6 || b < 1e-6) return;
    const toT = T.clone().sub(S);
    const d = Math.min(Math.max(toT.length(), Math.abs(a - b) + 1e-4), (a + b) * 0.9995);
    const u = toT.lengthSq() > 1e-12 ? toT.normalize() : M.clone().sub(S).normalize();
    // 曲げる向き：今のひじ・ひざの、根元と先を結ぶ線からのずれ。
    // ただし、ひざは前、ひじは後ろ（か下）にしか曲がらない。のびきっているときや逆を向いているときは決まった向きにする
    const leg = /Leg$/.test(upper);
    const fwd = bodyForward(leg);
    const off = M.clone().sub(S);
    const perp = off.sub(u.clone().multiplyScalar(off.dot(u)));
    const wrongWay = leg ? perp.dot(fwd) < a * 0.02 : perp.dot(fwd) > 0;
    if (perp.length() < a * 0.04 || wrongWay) {
      const pole = leg ? fwd.clone() : fwd.clone().multiplyScalar(-1).add(new THREE.Vector3(0, -0.5, 0));
      perp.copy(pole.sub(u.clone().multiplyScalar(pole.dot(u))));
      if (perp.lengthSq() < 1e-8) perp.set(0, leg ? 0 : -1, 0).add(fwd.clone().multiplyScalar(leg ? 1 : -1));
    }
    perp.normalize();
    const cosA = (a * a + d * d - b * b) / (2 * a * d);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const elbow = S.clone().addScaledVector(u, a * cosA).addScaledVector(perp, a * sinA);
    aim(upper, elbow);
    aim(lower, S.clone().addScaledVector(u, d));
  }

  /** 体の前の向き（世界）。左右の肩・股の位置と、腰から首への向きから求める */
  function bodyForward(leg) {
    const l = bonePos(leg ? 'leftUpperLeg' : 'leftUpperArm'), r = bonePos(leg ? 'rightUpperLeg' : 'rightUpperArm');
    const h = bonePos('hips'), n = bonePos('neck') || bonePos('head');
    if (!l || !r || !h || !n) return new THREE.Vector3(0, 0, 1);
    const f = new THREE.Vector3().crossVectors(l.sub(r), n.sub(h));
    return f.lengthSq() > 1e-12 ? f.normalize() : new THREE.Vector3(0, 0, 1);
  }

  /**
   * マウスの位置だけでは、手足の先が体の前か後ろかが決まらない。
   * 視線の上で、根元（肩・股）から同じ距離にある2点のうち、体の前にある方を選ぶ（手が背中に回りこまないように）
   */
  function frontPoint(upper, lower, T) {
    const S = bonePos(upper), M = bonePos(lower), W = tipPos(lower);
    if (!S || !M || !W) return T;
    const L = S.distanceTo(M) + M.distanceTo(W);
    const O = raycaster.ray.origin, D = raycaster.ray.direction;
    const fwd = bodyForward(/Leg$/.test(upper));
    let R = Math.min(T.distanceTo(S), L * 0.999);
    // 前か後ろから見ているときは、根元の近く（体の中）に来ないよう、腕・脚の長さの 7 割より遠くの前に出す
    if (Math.abs(D.dot(fwd)) > 0.6) R = Math.max(R, L * 0.7);
    const OS = O.clone().sub(S);
    const b = D.dot(OS), c = OS.lengthSq() - R * R;
    const disc = b * b - c;
    if (disc < 0) return T;
    let best = T, bestF = -Infinity;
    for (const t of [-b - Math.sqrt(disc), -b + Math.sqrt(disc)]) {
      if (t <= 0) continue;
      const P = O.clone().addScaledVector(D, t);
      const f = P.clone().sub(S).dot(fwd);
      if (f > bestF) { bestF = f; best = P; }
    }
    return best;
  }

  /** 印をマウスの位置（画面に平行な面の上）へ動かす */
  function dragTo(name, cx, cy) {
    const end = tipPos(name);
    if (!end) return;
    const r = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), end);
    const T = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    if (!T) return;
    // ドラッグの間は床に着け直さない（足の高さが変わると体ごと上下して、印がマウスから離れるため）。離したときに着け直す
    const up = ikLimb(name);
    if (up) reach(up, name, frontPoint(up, name, T));
    else aim(name, T);
    E.drag.moved = true;
    V.pose = 'edit';
    V.vpd = null;
    if (V.props.some((p) => p.hand)) placeThings();
    updateStructure();
    rt.scene = true;
    V.dirty = true;
    if (E.cb) E.cb({ selected: E.sel, bones: V.bones, live: true });
  }

  /** 直した形を当てる。live（つまみを動かしている間）は揺れものを軽く動かし、手が止まったらきちんと落ち着かせる */
  function repose(live = false) {
    if (!V.rig) return;
    V.pose = 'edit';
    V.vpd = null;
    V.rig.root.position.set(V.shift[0], 0, V.shift[1]);
    V.rig.pose(V.bones);
    settle({}, false, live);
    clearTimeout(E.later);
    if (live) E.later = setTimeout(() => { if (V.pose === 'edit' && !E.drag) repose(); }, 200);
  }
  function setBone(name, rot, live = false) {
    if (!Figure.BONE_PARENT.hasOwnProperty(name)) return;
    V.bones = Figure.cleanBones({ ...(V.bones || {}), [name]: rot });
    repose(live);
    emit();
  }
  function select(name) {
    E.sel = V.rig && V.rig.has(name) ? name : '';
    V.dirty = true;
    emit();
  }
  function checkpoint() {
    E.history.push({ bones: V.bones || {}, props: V.props, shift: V.shift }); // どれも、替えるときは新しく作るので、写しは要らない
    if (E.history.length > 60) E.history.shift();
  }
  function emit() { if (E.cb) E.cb({ selected: E.sel, bones: V.bones, canUndo: E.history.length > 0 }); }
  function setEditing(on) {
    on = !!on && !!V.rig;
    if (E.on === on) return;
    E.on = on;
    E.history = [];
    E.drag = null;
    if (!on) E.sel = '';
    else if (V.vpd) applyPose('stand');
    layer.hidden = !on;
    if (on) buildMarks();
    applyLightingMode();
    applyLook();
    V.dirty = true;
    emit();
  }

  // キーボード：F・Home で全身、テンキー（数字）1・3・7で正面・横・上（Ctrl で反対側）、矢印で回す、＋−で寄る
  canvas.addEventListener('keydown', (e) => {
    if (!V.interactive) return;
    const a = angles();
    const zoomNow = fitDistance() / a.dist;
    const k = e.code;
    let done = true;
    if (k === 'KeyF' || k === 'Home' || k === 'NumpadDecimal') frameAll();
    else if (k === 'Numpad1' || k === 'Digit1') place(e.ctrlKey ? 180 : 0, 0, zoomNow);
    else if (k === 'Numpad3' || k === 'Digit3') place(e.ctrlKey ? -90 : 90, 0, zoomNow);
    else if (k === 'Numpad7' || k === 'Digit7') place(a.yaw, e.ctrlKey ? -88 : 88, zoomNow);
    else if (k === 'ArrowLeft' || k === 'Numpad4') place(a.yaw - 15, a.pitch, zoomNow);
    else if (k === 'ArrowRight' || k === 'Numpad6') place(a.yaw + 15, a.pitch, zoomNow);
    else if (k === 'ArrowUp' || k === 'Numpad8') place(a.yaw, a.pitch + 15, zoomNow);
    else if (k === 'ArrowDown' || k === 'Numpad2') place(a.yaw, a.pitch - 15, zoomNow);
    else if (k === 'NumpadAdd' || k === 'Equal' || k === 'Semicolon') place(a.yaw, a.pitch, zoomNow * 1.15);
    else if (k === 'NumpadSubtract' || k === 'Minus') place(a.yaw, a.pitch, zoomNow / 1.15);
    else done = false;
    if (done) e.preventDefault();
  });

  // ---------- 画づくり ----------
  // 写実：まわりからの光（部屋の環境光）・物の間の陰（GTAO）・色の仕上げ。アニメ・写実とも輪郭線とアンチエイリアスはここで
  const pmrem = new THREE.PMREMGenerator(renderer);
  let roomEnv = null;
  const envTexture = () => (roomEnv = roomEnv || pmrem.fromScene(new RoomEnvironment(), 0.04).texture);
  const outline = new OutlineEffect(renderer, { defaultThickness: 0.003, defaultColor: [0.12, 0.12, 0.14], defaultAlpha: 1 });
  let composer = null, gtao = null;
  const finish = shade.finish; // アニメの仕上げ（にじむ光・色のめりはり）

  class ScenePass extends Pass {
    constructor() { super(); this.needsSwap = false; }
    render(r, writeBuffer, readBuffer) {
      r.setRenderTarget(this.renderToScreen ? null : readBuffer);
      r.clear();
      // 輪郭線：アニメ（ゲーム風）の色つきは MToon が自分で描くので重ねない
      if (V.outline && V.look !== 'silhouette' && V.look !== 'clay' && !animeOn()) outline.render(scene, camera);
      else r.render(scene, camera);
    }
  }

  function ensureComposer() {
    if (composer) return composer;
    const { w, h } = size();
    const pr = renderer.getPixelRatio();
    const target = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: 4 });
    composer = new EffectComposer(renderer, target);
    composer.addPass(new ScenePass());
    gtao = new GTAOPass(scene, camera, w, h);
    gtao.updateGtaoMaterial({ radius: 0.12, distanceExponent: 1.5, thickness: 1, scale: 1, samples: 16 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    gtao.blendIntensity = 0.6;
    composer.addPass(gtao);
    composer.addPass(finish);
    composer.addPass(new OutputPass());
    composer.setSize(w, h);
    return composer;
  }

  /** 画面の後ろの色（軽い以外では背景を塗る） */
  function backColor() {
    for (let el = canvas; el && el !== document.documentElement; el = el.parentElement) {
      const c = getComputedStyle(el).backgroundColor;
      const m = c && c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
      if (m && (m[4] === undefined || Number(m[4]) > 0.5)) return new THREE.Color(`rgb(${m[1]}, ${m[2]}, ${m[3]})`);
    }
    return new THREE.Color(0xf2f0ec);
  }

  // ---------- レイトレーシング（パストレーシング） ----------
  // 光が物に当たって跳ね返るのを1画素ずつ計算して、少しずつ重ねていく。止まっているほどきれいになる。
  const rt = { tracer: null, ok: true, scene: true, cam: true, light: true, lastSamples: -1, failed: '' };
  let rtSky = null;
  function tracer() {
    if (rt.tracer || !rt.ok) return rt.tracer;
    try {
      const t = new WebGLPathTracer(renderer);
      t.tiles.set(2, 2);
      t.minSamples = 2;
      t.renderDelay = 30;
      t.fadeDuration = 250;
      t.dynamicLowRes = true;
      t.lowResScale = 0.35;
      t.bounces = 6;
      t.transmissiveBounces = 40; // 重なった髪の毛の切り抜きを通り抜けられる回数
      t.filterGlossyFactor = 0.5;
      t.renderScale = Math.min(1, 1.25 / renderer.getPixelRatio());
      rt.tracer = t;
    } catch (e) {
      rt.ok = false;
      rt.failed = String(e && e.message ? e.message : e);
    }
    return rt.tracer;
  }
  /** レイトレーシングで描けるとき（色つき・粘土で、モデルが見えているとき） */
  // ポーズを作っている間は、すぐ描ける表示にする（レイトレーシングは止めて見るとき用）
  const rtUsable = () => V.quality === 'rt' && rt.ok && (V.look === 'color' || V.look === 'clay') && !E.on;
  const rtRunning = () => rtUsable() && !!V.rig && V.visible && !!tracer();

  // レイトレーシングには、モデルをそのまま渡さず「今のポーズで固めた、材質1つずつの形」に作り直して渡す。
  // （three-gpu-pathtracer 0.0.23 は材質の番号を頂点ごとに持つので、VRM の輪郭線の殻のように
  //   同じ頂点を2つの材質で使う形だと番号が上書きされる。マテリアルだけ替えたときも番号を付け直さない）
  const rtScene = new THREE.Scene();
  const rtSun = new THREE.DirectionalLight(0xffffff, 2.2);
  const rtFloor = new THREE.Mesh(floor.geometry, solidFloorMat);
  rtFloor.rotation.x = -Math.PI / 2;
  rtScene.add(rtSun, rtSun.target, rtFloor);
  let rtParts = [];

  const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _sk = new THREE.Matrix4(), _bm = new THREE.Matrix4(), _nm = new THREE.Matrix3();
  /** 1つのメッシュを今のポーズ・置き場所で固めた位置・向き・UV */
  function bakeMesh(o) {
    const g = o.geometry;
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    const n = pos.count;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
    const skinned = o.isSkinnedMesh && o.skeleton && g.attributes.skinIndex;
    const si = skinned && g.attributes.skinIndex, sw = skinned && g.attributes.skinWeight;
    if (!skinned) _nm.getNormalMatrix(o.matrixWorld);
    for (let i = 0; i < n; i++) {
      o.getVertexPosition(i, _p); // 表情（モーフ）と骨の動きを当てた位置（メッシュの中の座標）
      _p.applyMatrix4(o.matrixWorld);
      P[i * 3] = _p.x; P[i * 3 + 1] = _p.y; P[i * 3 + 2] = _p.z;
      if (!nor) continue;
      _n.fromBufferAttribute(nor, i);
      if (skinned) {
        // 向き（法線）も、骨の重みで混ぜた行列で回す
        const e = _sk.elements;
        e.fill(0);
        for (let k = 0; k < 4; k++) {
          const w = sw.getComponent(i, k);
          if (!w) continue;
          const b = si.getComponent(i, k);
          _bm.multiplyMatrices(o.skeleton.bones[b].matrixWorld, o.skeleton.boneInverses[b]);
          for (let j = 0; j < 16; j++) e[j] += _bm.elements[j] * w;
        }
        _sk.premultiply(o.bindMatrixInverse).multiply(o.bindMatrix).premultiply(o.matrixWorld);
        _nm.getNormalMatrix(_sk);
      }
      _n.applyMatrix3(_nm).normalize();
      N[i * 3] = _n.x; N[i * 3 + 1] = _n.y; N[i * 3 + 2] = _n.z;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(P, 3));
    if (nor) out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    if (uv) out.setAttribute('uv', uv);
    return out;
  }

  /** 光の計算に渡す形を作り直す（ポーズ・モデル・見せ方を替えたとき） */
  function rtBuild() {
    for (const m of rtParts) { rtScene.remove(m); m.geometry.dispose(); }
    rtParts = [];
    const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); rtScene.add(m); rtParts.push(m); };
    const skip = (m) => !m || m.visible === false || m.userData.ptSkip;
    V.rig.root.updateMatrixWorld(true);
    V.rig.root.traverseVisible((o) => {
      if (!o.isMesh) return;
      const mats = [].concat(o.material);
      if (mats.every(skip)) return;
      const baked = bakeMesh(o);
      const g = o.geometry;
      const total = g.index ? g.index.count : g.attributes.position.count;
      const groups = g.groups.length ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
      for (const gr of groups) {
        const mat = Array.isArray(o.material) ? o.material[gr.materialIndex] : o.material;
        if (skip(mat)) continue;
        const end = Math.min(total, gr.start + gr.count);
        const idx = new Uint32Array(end - gr.start);
        for (let i = gr.start; i < end; i++) idx[i - gr.start] = g.index ? g.index.getX(i) : i;
        const part = baked.clone(); // 位置などは同じ配列を共有し、三角形の並びだけ別にする
        for (const k of Object.keys(baked.attributes)) part.setAttribute(k, baked.attributes[k]);
        part.setIndex(new THREE.BufferAttribute(idx, 1));
        add(part, mat);
      }
    });
    if (things.root.visible) for (const o of things.meshes) add(o.geometry.clone().applyMatrix4(o.matrixWorld), o.material);
  }

  function rtSetScene() {
    const t = tracer();
    const bg = backColor();
    rtSky = rtSky || new GradientEquirectTexture(64);
    rtSky.topColor.set(0xfdfcfa);
    rtSky.bottomColor.copy(bg).multiplyScalar(0.55);
    rtSky.update();
    rtScene.background = bg;
    rtScene.environment = rtSky;
    rtScene.environmentIntensity = 0.9;
    solidFloorMat.color.copy(bg);
    rtFloor.visible = V.look !== 'silhouette';
    rtBuild();
    rtLight();
    t._generator = new PathTracingSceneGenerator(); // 形を毎回まるごと組み直させる（内部の作りを使う：版を固定しているので可）
    t.setScene(rtScene, camera);
    rt.scene = false; rt.cam = false; rt.light = false;
  }
  function rtLight() {
    rtSun.position.copy(sun.position);
    rtSun.target.position.copy(sun.target.position);
    rtSun.intensity = sun.intensity;
    rtSun.updateMatrixWorld();
    rtSun.target.updateMatrixWorld();
  }

  function renderRT() {
    const t = rt.tracer;
    updateProjection();
    if (rt.scene) rtSetScene();
    if (rt.cam) { t.updateCamera(); rt.cam = false; rt.light = true; }
    if (rt.light) { rtLight(); t.updateLights(); rt.light = false; }
    if (t.samples >= RT_MAX_SAMPLES && !V.dirty) return;
    V.dirty = false;
    t.renderSample();
    drawOverlay();
    const n = Math.floor(t.samples);
    if (n !== rt.lastSamples) { rt.lastSamples = n; if (renderCb) renderCb({ quality: 'rt', samples: n, max: RT_MAX_SAMPLES }); }
  }

  /** 描き方ごとの光と仕上げ。real（写実）はレイトレーシングを使えない見せ方のときも */
  const renderMode = () => (V.quality === 'fast' ? 'fast' : animeOn() ? 'anime' : animeQ() ? 'anime-plain' : 'real');
  function applyLightingMode() {
    const mode = renderMode();
    const real = mode === 'real';
    // 写実だけ色の仕上げ（トーンマッピング）をかける。アニメ調にかけると色が白っぽく霞む
    renderer.toneMapping = real ? THREE.NeutralToneMapping : THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    const big = mode !== 'fast';
    if (sun.shadow.mapSize.x !== (big ? 4096 : 2048)) {
      sun.shadow.mapSize.set(big ? 4096 : 2048, big ? 4096 : 2048);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    sun.shadow.radius = V.quality === 'soft' ? 5 : big ? 2.5 : 1;
    // アニメ：明るい側がちょうどモデルの色になる強さ（MToon は影の側を影色で塗る）
    sun.intensity = mode === 'anime' ? 2.4 : 2.2;
    hemi.intensity = mode === 'anime' ? 0.9 : real ? 0.7 : 1.1;
    shadowFloorMat.opacity = mode === 'anime' ? 0.3 : big ? 0.22 : 0.18;
    shadowFloorMat.color.set(mode === 'anime' ? 0x3b3658 : 0x000000); // アニメの落ち影は、黒でなく青紫
    shade.setStyle(V.quality === 'soft' ? 1 : 0);
    if (gtao) gtao.enabled = real; // 物の間の陰は写実だけ（アニメ調ではくすむ）
    rt.light = true;
  }

  /** 画質を替える */
  function setQuality(q) {
    const prev = V.quality;
    V.quality = Figure.qualityOf(q);
    applyLightingMode();
    if (V.quality === 'rt') tracer();
    if (V.quality === 'rt' && !rt.ok) setStatus('この PC ではレイトレーシングが使えないので「写実」で表示します');
    if (prev !== V.quality) { scene.environment = null; scene.background = null; }
    applyLook();
    rt.scene = true;
    rt.lastSamples = -1;
    if (renderCb) renderCb({ quality: V.quality, samples: 0, max: RT_MAX_SAMPLES, rtLook: V.quality === 'rt' && !rtUsable() });
    V.dirty = true;
  }

  function drawOverlay() {
    if (!structure.visible) return;
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.clearDepth();
    renderer.render(over, camera);
    renderer.autoClear = ac;
  }

  /** 奥行きの1枚目に入れないもの（床・目印・関節の印） */
  const depthHidden = () => scene.children.filter((o) => (o.isMesh || o.isGroup || o.isLine) && o !== things.root && (!V.rig || o !== V.rig.root));

  function draw() {
    updateProjection();
    if (V.rig) V.rig.root.visible = V.visible;
    things.root.visible = V.visible;
    if (V.quality === 'fast') {
      scene.environment = null;
      scene.background = null;
      renderer.render(scene, camera);
    } else {
      // アニメ・写実（レイトレーシングを使えない見せ方のときも）
      const real = renderMode() === 'real';
      scene.background = backColor();
      scene.environment = real ? envTexture() : null;
      scene.environmentIntensity = 0.55;
      ensureComposer();
      gtao.enabled = real;
      finish.enabled = animeOn();
      if (finish.enabled) {
        headToShade();
        shade.renderDepth(scene, camera, depthHidden(), composer.readBuffer.width, composer.readBuffer.height);
      }
      composer.render();
    }
    drawOverlay();
    if (E.on) placeMarks();
  }

  function resize() {
    const { w, h } = size();
    renderer.setSize(w, h, false);
    if (composer) { composer.setSize(w, h); gtao.setSize(w, h); }
    rt.cam = true;
    V.dirty = true;
  }
  new ResizeObserver(resize).observe(canvas.parentElement);

  let renderCb = null;
  function loop() {
    requestAnimationFrame(loop);
    if (!V.active) return;
    controls.update(); // なめらかに止まる動き（動いたら 'change' が来る）
    if (rtRunning()) { renderRT(); return; }
    if (!V.dirty) return;
    V.dirty = false;
    draw();
  }
  requestAnimationFrame(loop);

  function setStatus(msg) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.hidden = !msg;
  }

  setControls('standard');
  V.center.set(0, 0.8, 0);
  place(25, 8, 1);
  V.framed = false;

  // ---------- 外に見せる ----------
  const api = {
    ready: true,
    /** 表示している・していない（していないときは描かない） */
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
    get canVpd() { return !!(V.rig && V.rig.poseVpd); },
    get vpdActive() { return !!V.vpd; },
    get info() { return V.rig ? V.rig.info : null; },
    setPose(id, { jitter = 0 } = {}) {
      const p = Figure.POSE[id] || Figure.POSE.stand;
      V.recipe = { jitter, seed: Math.floor(Math.random() * 1e9) };
      applyPose(p.id, null);
      E.history = [];
      emit();
    },
    /**
     * 関節の角度（ボーン名 → [x,y,z]度）を当てる。id は自分のポーズなら 'my:…'、作っている途中なら 'edit'。
     * props は小物（椅子・本など）。省くと、今の小物と立つ場所のまま
     */
    setBones(bones, id = 'edit', props) { applyPose(id, Figure.cleanBones(bones), props && Figure.cleanProps(props)); emit(); },
    /** 今の関節の角度（写し） */
    get bones() { return Figure.cleanBones(V.bones || {}); },
    /** 今の小物（写し） */
    get props() { return Figure.cleanProps(V.props); },
    // ---- ポーズを作る ----
    setEditing,
    get editing() { return E.on; },
    /** モデルに指の骨があるか（手の形を選べるか） */
    get hasFingers() { return !!V.rig && Figure.FINGER_BONES.some((n) => V.rig.has(n)); },
    /** 手首・足首の印で、腕・脚ごと動かす（IK）か */
    setIk(on) { E.ik = !!on; },
    /** モデルにある関節（作れるもの） */
    get joints() { return editable(); },
    select,
    get selected() { return E.sel; },
    /** 1つの関節の角度を変える（つまみ）。変える前に checkpoint() を呼ぶと、元に戻せる */
    setBone(name, rot) { setBone(name, rot, true); },
    /** 関節を、骨の向きを軸にひねる（度） */
    twist(name, deg) {
      const j = Figure.jointInfo(name);
      if (!j) return;
      checkpoint();
      const q = qOf((V.bones && V.bones[name]) || [0, 0, 0]).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...j.twist).normalize(), deg * DEG));
      setBone(name, degOf(q));
    },
    checkpoint() { checkpoint(); emit(); },
    undo() {
      const h = E.history.pop();
      if (!h) return;
      Object.assign(V, h);
      repose();
      emit();
    },
    /** 関節を選んだ・角度が変わったとき { selected, bones, canUndo, live }（live はドラッグの途中） */
    onEdit(cb) { E.cb = cb; },
    /** 角度・レンズ・光。yaw か pitch か zoom を渡すと、体の中心を見る位置に置き直す */
    setView(v) {
      if (v.lens !== undefined) setLens(v.lens);
      if (v.light !== undefined) { V.light = v.light; rt.light = true; }
      if (v.lightHeight !== undefined) { V.lightHeight = Math.max(5, Math.min(85, v.lightHeight)); rt.light = true; }
      if (v.yaw !== undefined || v.pitch !== undefined || v.zoom !== undefined) {
        const a = V.framed ? angles() : { yaw: 25, pitch: 8 };
        place(v.yaw ?? a.yaw, v.pitch ?? a.pitch, v.zoom ?? 1);
      }
      V.dirty = true;
    },
    /** 向きはそのままで全身が入るように戻す */
    frameAll() { frameAll(); },
    view,
    setLook(kind) { V.look = ['color', 'clay', 'toon', 'silhouette'].includes(kind) ? kind : 'color'; applyLightingMode(); applyLook(); if (renderCb) renderCb({ quality: V.quality, samples: 0, max: RT_MAX_SAMPLES, rtLook: V.quality === 'rt' && !rtUsable() }); },
    setStructure(on) { V.structure = !!on; updateStructure(); V.dirty = true; },
    setQuality,
    setControls,
    setOutline(on) { V.outline = !!on; setAnimeOutlineVisible(); V.dirty = true; },
    /** 記憶で描くときに隠す */
    setVisible(on) { V.visible = !!on; V.dirty = true; },
    /** ドラッグで回せるか（ドリル中は回せない） */
    setInteractive(on) { V.interactive = !!on; controls.enabled = !!on; canvas.classList.toggle('locked', !on); },
    /** 角度が変わったとき（ドラッグなど） */
    onChange(cb) { changeCb = cb; },
    /** Alt＋ドラッグで光を変えたとき */
    onLight(cb) { lightCb = cb; },
    /** 描いたとき（レイトレーシングの進み具合） */
    onRender(cb) { renderCb = cb; },
    get pose() { return V.pose; },
    get model() { return V.model; },
    get quality() { return V.quality; },
    get rtAvailable() { return rt.ok; },
    /** テスト用 */
    _bone(name) { const p = bonePos(name); return p ? [p.x, p.y, p.z] : null; },
    _redraw() { V.dirty = true; },
    /** テスト用：関節を、決まった向き（dir）と距離から見る */
    _focus(name, dir, dist) {
      const p = bonePos(name);
      if (!p) return false;
      controls.target.copy(p);
      camera.position.copy(p).add(new THREE.Vector3(...dir).normalize().multiplyScalar(dist));
      controls.update();
      V.dirty = true;
      return true;
    },
    /** テスト用：材質の名前と、顔・髪として扱うか */
    _materials() { const out = []; if (V.rig) V.rig.root.traverse((o) => { if (o.isMesh && orig.has(o)) [].concat(orig.get(o)).forEach((m) => out.push([m.name, isFacePart(m) ? 'face' : isHairPart(m) ? 'hair' : ''])); }); return out; },
    _state() { return { quality: V.quality, controls: V.controls, look: V.look, rt: rtRunning(), samples: rt.tracer ? Math.floor(rt.tracer.samples) : 0, rtFailed: rt.failed, target: controls.target.toArray(), cam: camera.position.toArray(), buttons: { ...controls.mouseButtons } }; },
  };
  // テクスチャが届いたら描き直す。アニメの影色はトゥーンテクスチャから取るので、届いた後に作り直す
  let reanimeT = null;
  const handle = {
    texturesArrived() {
      V.dirty = true; rt.scene = true;
      clearTimeout(reanimeT);
      reanimeT = setTimeout(() => {
        if (!looks.anime || !V.rig || V.rig.kind === 'vrm') return;
        toonShadeCache.clear();
        delete looks.anime;
        applyLook();
      }, 400);
    },
  };
  views.add(handle);
  return api;
}

// ---------- 起動 ----------
// お手本窓（#fig-canvas → window.Figure3D）とメイン窓のタブ（#m3d-canvas → window.Model3D）
for (const [canvasId, statusId, name] of [['fig-canvas', 'fig-loading', 'Figure3D'], ['m3d-canvas', 'm3d-loading', 'Model3D']]) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) continue;
  window[name] = createFigureView({ canvas, statusEl: document.getElementById(statusId) });
  window.dispatchEvent(new Event(`${name.toLowerCase()}-ready`));
}
