// PMX・PMD の揺れもの（髪・スカート・しっぽなど）が、ポーズに合わせて落ち着く形を求める。figure3d.js から使う。
// 動かし続ける物理演算ではない（絵を描くお手本なので、止まっている方がよい）。モデルに入っている剛体の設定を使い、
//   ・物理で動く骨は、根元から順に、作者が作った形へ戻ろうとする。体が傾いたら、その分だけ下へ垂れる
//   ・体に付いた剛体（球・箱・カプセル）には入らない。初めから入っている分は、それ以上は入らない
//   ・スカートのように横につながった骨どうしは、離れすぎない
//   ・床と、椅子の座面より下へは行かない
import * as THREE from './vendor/three/three.module.min.js';

const DOWN = new THREE.Vector3(0, -1, 0);

/**
 * mesh：MMDLoader が作ったメッシュ（作者の作った形のまま、世界の行列も計算してあること）
 * body：体の骨（ボーン名 → 骨。物理が付いていても動かさない）
 * 返すもの：動かすものが無ければ null。あれば { reset(), step(回数, { floor, seat }) }
 */
export function createSway(mesh, map) {
  const body = new Set(Object.values(map).filter(Boolean));
  const { rigidBodies = [], constraints = [] } = mesh.geometry.userData.MMD || {};
  const B = mesh.skeleton.bones;
  const K = mesh.getWorldScale(new THREE.Vector3()).x;
  const posOf = (o, out = new THREE.Vector3()) => out.setFromMatrixPosition(o.matrixWorld);
  const turnOf = (o, out = new THREE.Quaternion()) => o.getWorldQuaternion(out);

  // ---------- 当たり（体に付いた剛体） ----------
  const solids = [];
  for (const r of rigidBodies) {
    const b = B[r.boneIndex];
    if (!b || (r.type !== 0 && !body.has(b))) continue;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...r.rotation));
    const size = [r.width, r.height, r.depth];
    let axis = new THREE.Vector3(0, 1, 0), half = 0, radius = r.width;
    if (r.shapeType === 2) half = r.height / 2;
    else if (r.shapeType === 1) { // 箱は、いちばん長い向きのカプセルで代える
      const i = size.indexOf(Math.max(...size)), rest = size.filter((_, j) => j !== i);
      axis = new THREE.Vector3().setComponent(i, 1);
      radius = Math.sqrt(rest[0] * rest[1]);
      half = Math.max(0, size[i] - radius);
    }
    axis.applyQuaternion(q).multiplyScalar(half);
    const at = new THREE.Vector3(...r.position);
    solids.push({ b, a0: at.clone().sub(axis), b0: at.clone().add(axis), a: new THREE.Vector3(), b1: new THREE.Vector3(), r: radius * K, group: r.groupIndex, hits: r.groupTarget });
  }
  // スカートだけに当てるもの：太もも（モデルの剛体は細いことが多いので、脚の付け根の幅から太さを見積もる）と、
  // 両脚の間（布は脚の間へは落ちず、両方の太ももに渡って張る）
  const { leftUpperLeg: hl, rightUpperLeg: hr, leftLowerLeg: kl, rightLowerLeg: kr } = map;
  const legged = !!(hl && hr && kl && kr);
  const laps = legged ? [[hl, hl, kl, kl], [hr, hr, kr, kr], [hl, hr, kl, kr]].map((of) => ({ of, a: new THREE.Vector3(), b1: new THREE.Vector3(), r: posOf(hl).distanceTo(posOf(hr)) * 0.48 })) : [];
  const mid = (a, b, out) => posOf(a, out).add(posOf(b, _d)).multiplyScalar(0.5);
  const _d = new THREE.Vector3(), _n = new THREE.Vector3();
  const placeSolids = () => {
    for (const { of, a, b1 } of laps) { mid(of[0], of[1], a); mid(of[2], of[3], b1); }
    for (const s of solids) { s.a.copy(s.a0).applyMatrix4(s.b.matrixWorld); s.b1.copy(s.b0).applyMatrix4(s.b.matrixWorld); }
  };
  /** 点 p から、カプセルの芯のいちばん近い所へのずれ（out）と距離 */
  const away = (s, p, out) => {
    _d.copy(s.b1).sub(s.a);
    const l = _d.lengthSq(), t = l > 1e-12 ? Math.min(1, Math.max(0, out.copy(p).sub(s.a).dot(_d) / l)) : 0;
    return out.copy(p).sub(s.a).addScaledVector(_d, -t).length();
  };

  // ---------- 動く骨 ----------
  const byBone = new Map();
  rigidBodies.forEach((r, i) => { const b = B[r.boneIndex]; if (b && r.type !== 0 && !body.has(b) && !byBone.has(b)) byBone.set(b, i); });
  if (!byBone.size) return null;
  placeSolids();
  const list = [];
  const visit = (o) => { // 根元から先の順に並べる
    if (byBone.has(o)) {
      const r = rigidBodies[byBone.get(o)];
      const head = posOf(o), kids = o.children.filter((c) => byBone.has(c));
      const tail = new THREE.Vector3();
      if (kids.length) kids.forEach((c) => tail.addScaledVector(posOf(c), 1 / kids.length));
      else tail.set(...r.position).multiplyScalar(2).applyMatrix4(o.matrixWorld); // 先の骨は、剛体の真ん中の倍の所まで
      const len = tail.distanceTo(head);
      if (len > 1e-4) {
        const rad = (r.shapeType === 1 ? Math.min(r.width, r.height, r.depth) : r.width) * K;
        const wq = turnOf(o).invert();
        const near = [], half = head.clone().lerp(tail, 0.5);
        const mind = (s, rs, to = near) => to.push({ s, r: Math.min(s.r + rs, away(s, tail, _n) * 0.985), half: Math.min(s.r + rs, away(s, half, _n) * 0.985) }); // 初めから近い分は、それ以上近づかないだけ
        for (const s of solids) {
          if (!(r.groupTarget & (1 << s.group)) || !(s.hits & (1 << r.groupIndex))) continue;
          mind(s, rad);
        }
        const breast = /胸|乳|おっぱい|bust|breast/i.test(o.name);
        list.push({ o, len, dir: tail.clone().sub(head).divideScalar(len).applyQuaternion(wq), q0: new THREE.Quaternion(), rest: turnOf(o.parent).invert(), soft: breast ? 0 : 0.8, near, mind, skirt: null, tail, home: new THREE.Vector3(), rad: Math.min(rad, 0.02), index: byBone.get(o) });
      }
    }
    o.children.forEach(visit);
  };
  B.filter((b) => !b.parent || !b.parent.isBone).forEach(visit);
  if (!list.length) return null;
  // 横のつながり：骨どうしの親子ではない拘束
  const at = new Map(list.map((j) => [j.index, j]));
  const side = [];
  for (const c of constraints) {
    const a = at.get(c.rigidBodyIndex1), b = at.get(c.rigidBodyIndex2);
    if (a && b && a.o.parent !== b.o && b.o.parent !== a.o) side.push({ a, b, max: a.tail.distanceTo(b.tail) * 1.12 });
  }

  // スカート：腰から下がっていて、横につながった骨。布は体の周りの自分の場所から横へずれないように、横向き（across）を覚える
  const under = (o, top) => { for (; o && top; o = o.parent) if (o === top) return true; return false; };
  const ring = new Set(side.flatMap(({ a, b }) => [a, b]));
  const waist = legged ? mid(hl, hr, new THREE.Vector3()) : null;
  if (waist) {
    for (const j of ring) {
      if (under(j.o, map.spine) || under(j.o, map.leftLowerLeg) || under(j.o, map.rightLowerLeg)) continue;
      let base = j.o.parent;
      while (list.some((x) => x.o === base)) base = base.parent;
      const out = j.tail.clone().sub(waist).setY(0);
      if (out.lengthSq() < 1e-8) continue;
      const inv = turnOf(base).invert();
      j.skirt = { base, across: new THREE.Vector3(-out.z, 0, out.x).normalize().applyQuaternion(inv), from: base.worldToLocal(j.tail.clone()), now: new THREE.Vector3(), at: new THREE.Vector3() };
      j.soft = 0.3; // 布は、寝ても脚の周りからあまり離れない
      j.near = j.near.filter(({ s }) => !under(s.b, map.spine)); // 下ろした腕や手では押さない
      for (const l of laps) j.mind(l, 0.01, j.near);
    }
  }

  const pq = new THREE.Quaternion(), wq = new THREE.Quaternion(), turn = new THREE.Quaternion(), v = new THREE.Vector3(), head = new THREE.Vector3(), now = new THREE.Vector3();
  const c = new THREE.Vector3();
  /** 体に入った点を外へ出す。骨の真ん中が入っているときも、先を動かして出す */
  function push(j, p, floor, seat) {
    posOf(j.o, head);
    for (const { s, r, half } of j.near) {
      for (const at of j.skirt ? [0.5, 1] : [1]) {
        const d = away(s, c.copy(head).lerp(p, at), _n), want = at === 1 ? r : half;
        if (d >= want || d < 1e-6) continue;
        _n.divideScalar(d);
        let go = want - d;
        if (j.skirt) { // 布は横へは逃げない：体の周りの同じ場所のまま、外か上へ出す
          _n.addScaledVector(j.skirt.now, -0.75 * _n.dot(j.skirt.now));
          const l = _n.length();
          if (l < 0.3) continue;
          _n.divideScalar(l);
          go = Math.min(go / l, 0.06);
        }
        p.addScaledVector(_n, at === 1 ? go : go * 1.6);
      }
    }
    if (j.skirt) p.addScaledVector(j.skirt.now, 0.3 * v.copy(j.skirt.at).sub(p).dot(j.skirt.now));
    if (floor !== null) p.y = Math.max(p.y, floor + j.rad);
    if (seat && p.y < seat.y + j.rad && p.y > seat.y - 0.5 && p.x > seat.x0 && p.x < seat.x1 && p.z > seat.z0 && p.z < seat.z1) p.y = seat.y + j.rad;
  }
  /** 骨の先の位置（tail）に合わせて、根元から順に骨を回す */
  function aim() {
    for (const j of list) {
      j.o.parent.updateWorldMatrix(false, false);
      turnOf(j.o.parent, pq);
      j.o.quaternion.copy(j.q0);
      j.o.updateMatrix();
      j.o.matrixWorld.multiplyMatrices(j.o.parent.matrixWorld, j.o.matrix);
      posOf(j.o, head);
      wq.copy(pq).multiply(j.q0);
      now.copy(j.dir).applyQuaternion(wq);
      v.copy(j.tail).sub(head);
      if (v.lengthSq() < 1e-10) v.copy(now);
      v.normalize();
      if (j.skirt && j.o.parent !== j.skirt.base) { // 布が裏返るほどは折れ曲がらない
        const a = now.angleTo(v), most = 1.1;
        if (a > most) v.applyAxisAngle(_n.crossVectors(v, now).normalize(), a - most);
      }
      j.tail.copy(head).addScaledVector(v, j.len);
      wq.premultiply(turn.setFromUnitVectors(now, v));
      j.o.quaternion.copy(pq.invert().multiply(wq));
      j.o.updateMatrix();
      j.o.matrixWorld.multiplyMatrices(j.o.parent.matrixWorld, j.o.matrix);
    }
  }
  /** 今のポーズ（体に付いたままの形）を、揺れものの元の形として覚える。keep なら骨の先の位置は前のまま */
  function begin(keep) {
    mesh.updateMatrixWorld(true);
    for (const j of list) {
      j.q0.copy(j.o.quaternion);
      if (!keep) j.tail.copy(j.dir).multiplyScalar(j.len).applyQuaternion(turnOf(j.o)).add(posOf(j.o));
    }
  }
  function step(n, { floor = null, seat = null, pull = 0.45 } = {}) {
    placeSolids();
    for (const { skirt: k } of list) if (k) { k.now.copy(k.across).applyQuaternion(turnOf(k.base, wq)); k.base.localToWorld(k.at.copy(k.from)); }
    for (let i = 0; i < n; i++) {
      for (const j of list) {
        // 目ざす向き：親に付いたままの向きに、体が傾いた分の「下」を足す
        turnOf(j.o.parent, pq);
        posOf(j.o, head);
        j.home.copy(j.dir).applyQuaternion(wq.copy(pq).multiply(j.q0));
        v.copy(DOWN).applyQuaternion(pq.multiply(j.rest)).negate().add(DOWN).multiplyScalar(j.soft);
        j.home.add(v);
        if (j.home.lengthSq() < 0.01) j.home.add(_n.set(0, 0, -0.2));
        j.home.normalize().multiplyScalar(j.len).add(head);
        j.tail.lerp(j.home, pull);
      }
      for (let k = 0; k < 3; k++) {
        for (const { a, b, max } of side) {
          const d = v.copy(b.tail).sub(a.tail).length();
          if (d > max) { v.multiplyScalar((d - max) / d / 2); a.tail.add(v); b.tail.sub(v); }
        }
        for (const j of list) push(j, j.tail, floor, seat);
      }
      aim();
    }
  }
  return { begin, step, size: list.length };
}
