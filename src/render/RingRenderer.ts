/**
 * Three.js + expo-gl 기반 3D 복싱 링 렌더러.
 *
 * - 링(캔버스·포스트·로프), 붉은 플레이어 글러브/복서, 푸른 상대 복서, 노란 코치 미트
 * - Cardboard SBS(좌/우 분할) 스테레오 VR 렌더링 ↔ 일반 단일 화면 렌더링 전환
 * - 1인칭(플레이어 시점, 머리 회전 반영) / 복기 3인칭(두 복서의 자세 재현) 카메라
 */

import type { ExpoWebGLRenderingContext } from 'expo-gl';
import * as THREE from 'three';
import type { HandSide } from '../types';
import type { BoxerPose } from './pose';
import type { RingRenderState } from './ringState';

const UP = new THREE.Vector3(0, 1, 0);
const PLAYER_Z = 1.05;
const AI_BASE_Z = 1.05;
const LIMB_UNIT = 1;
const EYE_HEIGHT = 1.58;
const IPD_HALF = 0.032;

const COLORS = {
  bg: 0x05070d,
  floor: 0x0b1220,
  mat: 0x1e3a8a,
  matEdge: 0x3b82f6,
  center: 0xfacc15,
  post: 0xef4444,
  rope: 0xf8fafc,
  ropeMid: 0xfacc15,
  playerBody: 0xdc2626,
  playerGlove: 0xef4444,
  playerShorts: 0x111827,
  skin: 0xd6a075,
  aiBody: 0x2563eb,
  aiGlove: 0x3b82f6,
  aiShorts: 0x0f172a,
  mitt: 0xfacc15,
  mittStrap: 0x1f2937,
};

type Side = 'L' | 'R';

interface BoxerRig {
  group: THREE.Group;
  torso: THREE.Mesh;
  head: THREE.Mesh;
  shorts: THREE.Mesh;
  legs: THREE.Mesh[];
  shoulders: Record<Side, THREE.Vector3>;
  gloves: Record<Side, THREE.Mesh>;
  arms: Record<Side, THREE.Mesh>;
  bodyMat: THREE.MeshLambertMaterial;
  gloveMat: THREE.MeshLambertMaterial;
  headMat: THREE.MeshLambertMaterial;
}

function createLimb(rMaterial: THREE.Material, radius: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(radius, radius, LIMB_UNIT, 8);
  return new THREE.Mesh(geo, rMaterial);
}

function placeLimb(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  if (len < 1e-5) return;
  mesh.position.copy(from).addScaledVector(dir, 0.5);
  mesh.scale.set(1, len / LIMB_UNIT, 1);
  mesh.quaternion.setFromUnitVectors(UP, dir.clone().normalize());
}

function buildBoxer(bodyColor: number, gloveColor: number, shortsColor: number): BoxerRig {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: bodyColor });
  const gloveMat = new THREE.MeshLambertMaterial({ color: gloveColor });
  const skinMat = new THREE.MeshLambertMaterial({ color: COLORS.skin });
  const shortsMat = new THREE.MeshLambertMaterial({ color: shortsColor });
  const legMat = new THREE.MeshLambertMaterial({ color: 0x1f2937 });

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.23, 0.42, 4, 12), bodyMat);
  torso.position.set(0, 1.1, 0);
  group.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), skinMat);
  head.position.set(0, 1.58, 0);
  group.add(head);
  // 헤드기어 느낌의 띠
  const headBand = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.028, 8, 18), bodyMat);
  headBand.position.set(0, 1.62, 0);
  headBand.rotation.x = Math.PI / 2;
  group.add(headBand);

  const shorts = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.3, 0.32), shortsMat);
  shorts.position.set(0, 0.7, 0);
  group.add(shorts);

  const legs = [
    createLimb(legMat, 0.085),
    createLimb(legMat, 0.085),
  ];
  const legL = new THREE.Vector3(-0.13, 0.52, 0);
  const legR = new THREE.Vector3(0.13, 0.52, 0);
  placeLimb(legs[0], legL, new THREE.Vector3(-0.15, 0.04, 0.02));
  placeLimb(legs[1], legR, new THREE.Vector3(0.15, 0.04, 0.02));
  group.add(legs[0], legs[1]);

  const shoulders: Record<Side, THREE.Vector3> = {
    L: new THREE.Vector3(-0.3, 1.36, 0.02),
    R: new THREE.Vector3(0.3, 1.36, 0.02),
  };
  const gloveGeo = new THREE.SphereGeometry(0.115, 14, 10);
  const gloveL = new THREE.Mesh(gloveGeo, gloveMat);
  const gloveR = new THREE.Mesh(gloveGeo, gloveMat);
  const armL = createLimb(skinMat, 0.05);
  const armR = createLimb(skinMat, 0.05);
  group.add(gloveL, gloveR, armL, armR);

  return {
    group,
    torso,
    head,
    shorts,
    legs,
    shoulders,
    gloves: { L: gloveL, R: gloveR },
    arms: { L: armL, R: armR },
    bodyMat,
    gloveMat,
    headMat: skinMat,
  };
}

/** 가드 상태별 글러브 로컬 목표 위치 (로컬 +z가 정면) */
function guardGloveLocal(side: Side, pose: BoxerPose): THREE.Vector3 {
  const sx = side === 'L' ? -1 : 1;
  switch (pose.guard) {
    case 'high':
      return new THREE.Vector3(sx * 0.19, 1.5, 0.28);
    case 'low':
      return new THREE.Vector3(sx * 0.25, 1.06, 0.24);
    case 'open':
      return new THREE.Vector3(sx * 0.36, 1.24, 0.1);
    case 'recovering':
      return new THREE.Vector3(sx * 0.23, 1.2, 0.24);
  }
}

function punchTargetLocal(side: Side, pose: BoxerPose): THREE.Vector3 {
  const sx = side === 'L' ? -1 : 1;
  switch (pose.punch) {
    case 'jab':
      return new THREE.Vector3(sx * 0.08, 1.38, 0.66);
    case 'straight':
      return new THREE.Vector3(sx * 0.08, 1.38, 0.84);
    case 'hook':
      return new THREE.Vector3(sx * 0.46, 1.32, 0.44);
    case 'uppercut':
      return new THREE.Vector3(sx * 0.12, 1.12, 0.52);
    default:
      return new THREE.Vector3(sx * 0.1, 1.36, 0.62);
  }
}

function applyPose(rig: BoxerRig, pose: BoxerPose): void {
  const baseL = guardGloveLocal('L', pose);
  const baseR = guardGloveLocal('R', pose);
  const extL = Math.max(0, Math.min(1, pose.leftExtend));
  const extR = Math.max(0, Math.min(1, pose.rightExtend));
  const tgtL = baseL.clone().lerp(punchTargetLocal('L', pose), extL);
  const tgtR = baseR.clone().lerp(punchTargetLocal('R', pose), extR);

  const shifted = (v: THREE.Vector3) => v.clone().add(new THREE.Vector3(pose.leanX * 0.18, 0, pose.leanZ * 0.14));

  rig.gloves.L.position.copy(shifted(tgtL));
  rig.gloves.R.position.copy(shifted(tgtR));
  placeLimb(rig.arms.L, shifted(rig.shoulders.L), rig.gloves.L.position);
  placeLimb(rig.arms.R, shifted(rig.shoulders.R), rig.gloves.R.position);

  // 피격 플래시 (글러브·몸통 발광)
  const flash = Math.max(0, Math.min(1, pose.flash));
  rig.gloveMat.emissive.setRGB(flash * 0.9, flash * 0.9, flash * 0.9);
  rig.bodyMat.emissive.setRGB(flash * 0.7, flash * 0.7, flash * 0.7);

  rig.group.rotation.z = -pose.leanX * 0.2;
  rig.group.rotation.x = pose.leanZ * 0.16;
  rig.group.position.y = -pose.crouch * 0.2;
}

export class RingRenderer {
  private readonly gl: ExpoWebGLRenderingContext;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camMain: THREE.PerspectiveCamera;
  private readonly camL: THREE.PerspectiveCamera;
  private readonly camR: THREE.PerspectiveCamera;
  private readonly playerRig: BoxerRig;
  private readonly aiRig: BoxerRig;
  private readonly mittGroup: THREE.Group;
  private readonly mittMat: THREE.MeshLambertMaterial;
  private stereo = false;
  private width: number;
  private height: number;
  private disposed = false;

  constructor(gl: ExpoWebGLRenderingContext) {
    this.gl = gl;
    this.width = Math.max(1, gl.drawingBufferWidth);
    this.height = Math.max(1, gl.drawingBufferHeight);

    const fakeCanvas = {
      width: this.width,
      height: this.height,
      style: {},
      clientWidth: this.width,
      clientHeight: this.height,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as HTMLCanvasElement;

    this.renderer = new THREE.WebGLRenderer({
      canvas: fakeCanvas,
      context: gl as unknown as WebGL2RenderingContext,
      antialias: false,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.setClearColor(COLORS.bg, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(COLORS.bg, 7, 16);

    const ambient = new THREE.AmbientLight(0xffffff, 1.15);
    this.scene.add(ambient);
    const key = new THREE.DirectionalLight(0xffffff, 1.9);
    key.position.set(2.5, 5.5, 3.5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x93c5fd, 0.8);
    rim.position.set(-3, 3, -4);
    this.scene.add(rim);

    this.buildRing();

    this.playerRig = buildBoxer(COLORS.playerBody, COLORS.playerGlove, COLORS.playerShorts);
    this.playerRig.group.position.set(0, 0, PLAYER_Z);
    this.playerRig.group.rotation.y = Math.PI; // 플레이어는 -z(상대) 방향을 본다
    this.scene.add(this.playerRig.group);

    this.aiRig = buildBoxer(COLORS.aiBody, COLORS.aiGlove, COLORS.aiShorts);
    this.aiRig.group.position.set(0, 0, -0.2);
    this.scene.add(this.aiRig.group);

    // 코치 미트
    this.mittGroup = new THREE.Group();
    this.mittMat = new THREE.MeshLambertMaterial({ color: COLORS.mitt, emissive: 0x000000 });
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.07, 20), this.mittMat);
    pad.rotation.x = Math.PI / 2;
    this.mittGroup.add(pad);
    const padFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.12, 20),
      new THREE.MeshLambertMaterial({ color: 0xfef08a }),
    );
    padFace.position.z = 0.038;
    this.mittGroup.add(padFace);
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.1, 0.14),
      new THREE.MeshLambertMaterial({ color: COLORS.mittStrap }),
    );
    strap.position.set(0, -0.16, -0.05);
    this.mittGroup.add(strap);
    this.mittGroup.visible = false;
    this.scene.add(this.mittGroup);

    const aspect = this.width / this.height;
    this.camMain = new THREE.PerspectiveCamera(72, aspect, 0.05, 40);
    this.camL = new THREE.PerspectiveCamera(72, aspect, 0.05, 40);
    this.camR = new THREE.PerspectiveCamera(72, aspect, 0.05, 40);
    this.scene.add(this.camMain);
  }

  private buildRing(): void {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshLambertMaterial({ color: COLORS.floor }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.01;
    this.scene.add(floor);

    const mat = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 0.06, 5.2),
      new THREE.MeshLambertMaterial({ color: COLORS.mat }),
    );
    mat.position.y = 0.01;
    this.scene.add(mat);

    const matBorder = new THREE.Mesh(
      new THREE.RingGeometry(2.45, 2.62, 4, 1),
      new THREE.MeshLambertMaterial({ color: COLORS.matEdge, side: THREE.DoubleSide }),
    );
    matBorder.rotation.x = -Math.PI / 2;
    matBorder.rotation.z = Math.PI / 4;
    matBorder.position.y = 0.045;
    this.scene.add(matBorder);

    const centerCircle = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.62, 32),
      new THREE.MeshLambertMaterial({ color: COLORS.center, side: THREE.DoubleSide }),
    );
    centerCircle.rotation.x = -Math.PI / 2;
    centerCircle.position.y = 0.05;
    this.scene.add(centerCircle);

    // 포스트 4개
    const postGeo = new THREE.CylinderGeometry(0.065, 0.07, 1.25, 10);
    const postMat = new THREE.MeshLambertMaterial({ color: COLORS.post });
    const corners: Array<[number, number]> = [
      [-2.5, -2.5],
      [2.5, -2.5],
      [-2.5, 2.5],
      [2.5, 2.5],
    ];
    for (const [x, z] of corners) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(x, 0.625, z);
      this.scene.add(post);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), postMat);
      cap.position.set(x, 1.28, z);
      this.scene.add(cap);
    }

    // 로프 3단 × 4면
    const heights = [0.5, 0.85, 1.18];
    const ropeMatA = new THREE.MeshLambertMaterial({ color: COLORS.rope });
    const ropeMatB = new THREE.MeshLambertMaterial({ color: COLORS.ropeMid });
    const sides: Array<[[number, number], [number, number]]> = [
      [[-2.5, -2.5], [2.5, -2.5]],
      [[-2.5, 2.5], [2.5, 2.5]],
      [[-2.5, -2.5], [-2.5, 2.5]],
      [[2.5, -2.5], [2.5, 2.5]],
    ];
    for (const [a, b] of sides) {
      heights.forEach((h, i) => {
        const rope = createLimb(i === 1 ? ropeMatB : ropeMatA, 0.035);
        placeLimb(rope, new THREE.Vector3(a[0], h, a[1]), new THREE.Vector3(b[0], h, b[1]));
        this.scene.add(rope);
      });
    }
  }

  setStereo(enabled: boolean): void {
    this.stereo = enabled;
  }

  private syncSize(): boolean {
    const w = Math.max(1, this.gl.drawingBufferWidth);
    const h = Math.max(1, this.gl.drawingBufferHeight);
    if (w !== this.width || h !== this.height) {
      this.width = w;
      this.height = h;
      this.renderer.setSize(w, h, false);
      return true;
    }
    return false;
  }

  /** 카메라 배치: 1인칭이면 머리 회전, 복기면 3인칭 */
  private updateCameras(state: RingRenderState): void {
    const viewW = this.stereo ? this.width / 2 : this.width;
    const aspect = viewW / this.height;

    if (state.cameraMode === 'replay') {
      const px = state.playerPos.x * 1.15;
      const ax = state.aiPos.x * 1.15;
      const centerZ = (PLAYER_Z + (AI_BASE_Z - Math.max(0.4, state.distanceCm / 100))) / 2;
      const target = new THREE.Vector3((px + ax) / 2, 0.95, centerZ);
      const eye = new THREE.Vector3((px + ax) / 2 + 1.5, 2.05, centerZ + 2.7);
      for (const cam of [this.camMain, this.camL, this.camR]) {
        cam.fov = 55;
        cam.aspect = aspect;
        cam.position.copy(eye);
        cam.lookAt(target);
        cam.updateProjectionMatrix();
      }
      // 스테레오 좌우 시점 분리
      const dir = new THREE.Vector3().subVectors(target, eye).normalize();
      const right = new THREE.Vector3().crossVectors(dir, UP).normalize();
      this.camL.position.addScaledVector(right, -IPD_HALF);
      this.camR.position.addScaledVector(right, IPD_HALF);
      this.camL.lookAt(target);
      this.camR.lookAt(target);
      return;
    }

    const px = state.playerPos.x * 1.15;
    const basePos = new THREE.Vector3(px, EYE_HEIGHT, PLAYER_Z);
    const yaw = state.headYaw;
    const pitch = state.headPitch;
    for (const cam of [this.camMain, this.camL, this.camR]) {
      cam.fov = 74;
      cam.aspect = aspect;
      cam.position.copy(basePos);
      cam.rotation.set(0, 0, 0);
      cam.rotation.order = 'YXZ';
      cam.rotation.y = yaw;
      cam.rotation.x = -pitch;
      cam.updateProjectionMatrix();
    }
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    this.camL.position.addScaledVector(right, -IPD_HALF);
    this.camR.position.addScaledVector(right, IPD_HALF);
  }

  /** 한 프레임 그리기 (gl.endFrameEXP 는 호출자가 부른다) */
  render(state: RingRenderState): void {
    if (this.disposed) return;
    const resized = this.syncSize();

    // 플레이어 위치·자세
    const px = state.playerPos.x * 1.15;
    this.playerRig.group.position.x = px;
    this.playerRig.group.position.z = PLAYER_Z;
    applyPose(this.playerRig, state.playerPose);
    this.playerRig.group.position.x = px; // applyPose 는 y만 건드린다
    this.playerRig.group.visible = state.showPlayerFigure;
    // 1인칭일 때는 플레이어 몸통을 숨기고 글러브만 카메라 기준으로 재배치한다
    if (state.cameraMode === 'firstPerson') {
      this.placeFirstPersonGloves(state, px);
    } else {
      // 복기(3인칭) 모드: 팔·글러브 원래 상태로 복원
      this.playerRig.arms.L.visible = true;
      this.playerRig.arms.R.visible = true;
      this.playerRig.gloves.L.visible = true;
      this.playerRig.gloves.R.visible = true;
      this.playerRig.gloves.L.scale.setScalar(1);
      this.playerRig.gloves.R.scale.setScalar(1);
    }

    // 상대 복서
    const ax = state.aiPos.x * 1.15;
    const distM = Math.max(0.42, state.distanceCm / 100);
    this.aiRig.group.position.x = ax;
    this.aiRig.group.position.z = AI_BASE_Z - distM;
    applyPose(this.aiRig, state.aiPose);
    this.aiRig.group.position.x = ax;
    this.aiRig.group.position.z = AI_BASE_Z - distM;
    this.aiRig.group.visible = state.showAI;

    // 코치 미트
    if (state.mode === 'mitt' && state.mitt.visible) {
      this.mittGroup.visible = true;
      this.mittGroup.position.set(px + state.mitt.x, state.mitt.y, PLAYER_Z + state.mitt.z);
      const flash = Math.max(0, Math.min(1, state.mitt.flash));
      const s = 1 + flash * 0.3;
      this.mittGroup.scale.set(s, s, s);
      this.mittMat.emissive.setRGB(flash, flash * 0.8, flash * 0.2);
      this.mittGroup.rotation.y = 0;
    } else {
      this.mittGroup.visible = false;
    }

    this.updateCameras(state);

    if (resized) this.renderer.setSize(this.width, this.height, false);

    if (this.stereo) {
      const halfW = Math.floor(this.width / 2);
      this.renderer.setScissorTest(true);
      this.renderer.setViewport(0, 0, halfW, this.height);
      this.renderer.setScissor(0, 0, halfW, this.height);
      this.renderer.render(this.scene, this.camL);
      this.renderer.setViewport(halfW, 0, this.width - halfW, this.height);
      this.renderer.setScissor(halfW, 0, this.width - halfW, this.height);
      this.renderer.render(this.scene, this.camR);
      this.renderer.setScissorTest(false);
    } else {
      this.renderer.setViewport(0, 0, this.width, this.height);
      this.renderer.render(this.scene, this.camMain);
    }
  }

  private placeFirstPersonGloves(state: RingRenderState, px: number): void {
    const pose = state.playerPose;
    const yaw = state.headYaw;
    const pitch = state.headPitch;
    // 카메라 기준 글러브 로컬 위치 (x 오른쪽+, y 위+, z 앞쪽은 음수)
    const local = (side: Side): THREE.Vector3 => {
      const sx = side === 'L' ? -1 : 1;
      let base: THREE.Vector3;
      switch (pose.guard) {
        case 'high':
          base = new THREE.Vector3(sx * 0.25, -0.22, -0.5);
          break;
        case 'low':
          base = new THREE.Vector3(sx * 0.3, -0.52, -0.45);
          break;
        case 'open':
          base = new THREE.Vector3(sx * 0.42, -0.32, -0.42);
          break;
        case 'recovering':
          base = new THREE.Vector3(sx * 0.3, -0.4, -0.48);
          break;
      }
      const ext = side === 'L' ? pose.leftExtend : pose.rightExtend;
      if (ext > 0.01) {
        const target = new THREE.Vector3(sx * 0.1, -0.16, -0.92);
        base.lerp(target, Math.max(0, Math.min(1, ext)));
      }
      base.x += pose.leanX * 0.18;
      base.y += pose.crouch * -0.12;
      return base;
    };

    const euler = new THREE.Euler(-pitch, yaw, 0, 'YXZ');
    const camBase = new THREE.Vector3(px, EYE_HEIGHT, PLAYER_Z);
    const gloveWorld = (side: Side): THREE.Vector3 =>
      local(side).applyEuler(euler).add(camBase);

    // 1인칭에서는 플레이어 몸통·머리·다리·팔은 숨기고 글러브만 보여준다
    this.playerRig.group.visible = false;
    const wl = gloveWorld('L');
    const wr = gloveWorld('R');
    // 글러브는 playerRig 의 자식이므로 로컬 좌표로 되돌려 넣는다
    const toLocal = (world: THREE.Vector3): THREE.Vector3 => {
      const v = world.clone();
      v.x -= px;
      v.z -= PLAYER_Z;
      v.applyEuler(new THREE.Euler(0, -Math.PI, 0));
      // playerRig 의 rotation.z/x(lean) 보정은 단순화를 위해 생략
      return v;
    };
    this.playerRig.gloves.L.position.copy(toLocal(wl));
    this.playerRig.gloves.R.position.copy(toLocal(wr));
    this.playerRig.arms.L.visible = false;
    this.playerRig.arms.R.visible = false;
    this.playerRig.gloves.L.visible = true;
    this.playerRig.gloves.R.visible = true;
    this.playerRig.gloves.L.scale.setScalar(0.92);
    this.playerRig.gloves.R.scale.setScalar(0.92);
    this.playerRig.gloveMat.emissive.setRGB(0, 0, 0);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.renderer.dispose();
    } catch {
      // ignore
    }
  }
}
