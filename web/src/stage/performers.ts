import {
  Euler,
  MathUtils,
  Quaternion,
  Vector3,
  type Group,
  type Object3D,
  type OrthographicCamera,
  type Vector2,
} from 'three';
import type { VRM } from '@pixiv/three-vrm';

import { boneOf, parentOf } from './bones';
import { duet } from './duet';

export interface Actor {
  rig: Group;
  vrm: VRM;
  height: number;
  sign: number;
  index: number;
  head: Object3D;
  neck: Object3D;
  eyes: Object3D[];
  reaction: number;
  last: Quaternion;
  pose(beat: number, dt: number, celebration: number): void;
  lastBeat: number;
  seeked: boolean;
  glance: number;
  offscreen: boolean;
  /** Undefined until the first frame, so that frame resets the spring bones. */
  solo: boolean | undefined;
}

const forward = new Vector3(0, 0, -1);
const halfTurn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
const face = new Vector3(),
  eye = new Vector3(),
  offset = new Vector3(),
  direction = new Vector3();
const rotation = new Quaternion(),
  parent = new Quaternion(),
  desired = new Quaternion();
const lean = new Euler(0, 0, 0, 'YXZ');

export function dancer(vrm: VRM, index: number, rig: Group): Actor {
  const b = boneOf(vrm, false);
  const head = b('head'),
    neck = b('neck'),
    eyes = (['leftEye', 'rightEye'] as const).map(boneOf(vrm, true));
  const height = b('leftEye').getWorldPosition(face).y;
  const sign = index ? 1 : -1;
  const pose = duet(b, (key) => vrm.humanoid.getNormalizedBoneNode(key), rig);
  const actor: Actor = {
    rig,
    vrm,
    height,
    sign,
    index,
    head,
    neck,
    eyes,
    reaction: 0,
    last: new Quaternion(),
    lastBeat: NaN,
    seeked: false,
    glance: 0,
    offscreen: false,
    solo: undefined,
    pose(beat, dt, celebration) {
      actor.seeked = Math.abs(beat - actor.lastBeat) > 0.48;
      actor.lastBeat = beat;
      actor.glance = pose(beat, rig.scale.x);
      actor.reaction = Math.max(0, actor.reaction - dt * 1.38);
      const wink = Math.sin(actor.reaction * Math.PI);
      const phase = (beat * 0.4 + index * 1.54) % 4.9;
      const exp = vrm.expressionManager;
      if (!exp) return;
      exp.setValue('blink', Math.max(0, 1 - Math.abs(phase - 1.25) * 12) * (1 - wink));
      exp.setValue(index ? 'blinkLeft' : 'blinkRight', Math.min(1, wink * 1.9));
      exp.setValue('relaxed', 0.18 + 0.21 * wink);
      exp.setValue('happy', 0.08 + 0.68 * celebration + 0.14 * wink);
      exp.setValue('aa', 0.02 + 0.055 * Math.max(0, Math.sin(beat * Math.PI)) + 0.18 * celebration);
    },
  };
  for (const joint of vrm.springBoneManager?.joints ?? []) {
    // Reset spring motion on cuts to avoid flinging hair and clothing across the stage.
    joint.center = rig;
    joint.settings.dragForce = Math.max(0.74, joint.settings.dragForce);
    joint.settings.stiffness *= 1.9;
  }
  vrm.springBoneManager?.reset();
  if (vrm.lookAt) vrm.lookAt.autoUpdate = false;
  return actor;
}

function localize(bone: Object3D, world: Quaternion) {
  bone.quaternion.copy(parentOf(bone).getWorldQuaternion(parent).invert()).multiply(world);
}

export function watch(
  a: Actor,
  camera: OrthographicCamera,
  cursor: Vector2 | null,
  dt: number,
  solo: boolean,
): void {
  const { rig, head, neck, eyes, vrm } = a;
  if (!rig.visible) {
    a.offscreen = true;
    return;
  }
  const b = boneOf(vrm, false);
  const span = camera.top - camera.bottom;
  const target = new Vector3(cursor?.x || 0, cursor?.y || 0, 0).unproject(camera);
  const anchor = rig.position.x;
  const top = rig.position.y + rig.scale.y * a.height;
  // Limit root travel to preserve a legible face on both sides of the player.
  head.getWorldPosition(face);
  if (!solo) {
    rig.position.x += MathUtils.clamp((anchor - face.x) * 0.28, -0.36, 0.36);
    rig.position.y += (top - face.y + rig.scale.y * 0.018) * 0.3;
  }
  head.getWorldPosition(face);
  if (!cursor) {
    target.x = solo ? face.x + a.glance * 0.62 : 0.36 * face.x + a.glance * 0.32;
    target.y = face.y + 0.05 * rig.scale.y + Math.abs(a.glance) * 0.14;
  }
  offset.subVectors(target, face);
  // Ease depth at the corners to limit eye rotation without shifting the projected target.
  const depth = Math.max(
    span * 0.46,
    Math.abs(offset.x) * 0.76,
    Math.abs(offset.y) * 1.87,
    0.52 * rig.scale.x,
  );
  target.z = face.z + depth;
  const yaw = Math.atan2(offset.x, depth),
    pitch = -Math.atan2(offset.y, Math.hypot(offset.x, depth));
  head.getWorldQuaternion(rotation);
  lean.setFromQuaternion(rotation.multiply(halfTurn), 'YXZ');
  const roll = MathUtils.clamp(lean.z, -0.29, 0.29) * 0.72;
  desired.setFromEuler(lean.set(pitch * 0.95, yaw * 0.94, roll)).multiply(halfTurn);
  rotation.copy(parentOf(neck).getWorldQuaternion(parent)).slerp(desired, 0.49);
  localize(neck, rotation);
  localize(head, desired);
  // Solve from the eyes after rotating the neck to keep pupils clear of the eyelids.
  for (let i = 0; i < 2; i++) {
    b('leftEye').getWorldPosition(face);
    face.lerp(b('rightEye').getWorldPosition(eye), 0.5);
    direction.subVectors(target, face);
    const turn = Math.atan2(direction.x, direction.z);
    const nod = -Math.atan2(direction.y, Math.hypot(direction.x, direction.z));
    desired.setFromEuler(lean.set(nod * 0.915, turn * 0.91, roll)).multiply(halfTurn);
    localize(head, desired);
  }
  const jump = desired.angleTo(a.last) > 0.27;
  a.last.copy(desired);
  vrm.update(dt);
  if (jump || a.seeked || a.offscreen || a.solo !== solo) vrm.springBoneManager?.reset();
  a.offscreen = false;
  a.solo = solo;

  for (const bone of eyes) {
    bone.getWorldPosition(eye);
    direction.subVectors(target, eye).normalize();
    // Correct each eye separately after VRM applies the head rotation.
    parentOf(bone).getWorldQuaternion(parent);
    direction.applyQuaternion(parent.invert());
    bone.quaternion.setFromUnitVectors(forward, direction);
  }
}
