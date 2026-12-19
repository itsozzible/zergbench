import { Euler, Quaternion, Vector3, type Object3D } from 'three';
import type { VRMHumanBoneName } from '@pixiv/three-vrm';
import { parentOf } from './bones';

/** Wrist x (outwards), y, z, finger direction (3), curl, elbow pole, palm tilt. */
type Pose = readonly [number, number, number, number, number, number, number, number, number];
type PoseField = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
/** Finger joints may be missing from a model; the solver skips those. */
type Chain = readonly [Object3D | null, Object3D | null, Object3D | null];
/** Beat, left arm, right arm, shift, facing, lean, bend, glance. */
type Key = readonly [number, Pose, Pose, number, number, number, number, number];
type Bone = (name: VRMHumanBoneName) => Object3D;
type MaybeBone = (name: VRMHumanBoneName) => Object3D | null;

function knuckle([joint]: Chain): Object3D {
  if (!joint) throw new Error('Missing proximal finger bone');
  return joint;
}
interface Limb {
  upper: Object3D;
  lower: Object3D;
  hand: Object3D;
  reach: [number, number];
  s: number;
}
interface Arm extends Limb {
  /** Index, middle, ring and little finger, each proximal to distal. */
  fingers: readonly [Chain, Chain, Chain, Chain];
}
interface Leg extends Limb {
  ankle: Vector3;
  base: Quaternion;
}

const V = () => new Vector3(),
  Q = () => new Quaternion();
const pivot = V(),
  wrist = V(),
  elbow = V(),
  direction = V(),
  side = V(),
  rotation = Q(),
  parent = Q(),
  axis = V();
const pole = V(),
  target = V(),
  normal = V(),
  delta = V(),
  chestRotation = Q();
const flip = new Quaternion(0, 1, 0, 0);

function point(bone: Object3D, child: Object3D, d: Vector3) {
  parentOf(bone).getWorldQuaternion(parent).invert();
  direction.copy(d).normalize().applyQuaternion(parent);
  bone.quaternion.setFromUnitVectors(axis.copy(child.position).normalize(), direction);
}

// Blocking from the linked edit. Coordinates are local to each shoulder.
const waist: Pose = [0.04, -0.245, 0.093, -0.48, -0.78, 0.2, 0.55, 0.93, 0.45];
const fist: Pose = [0.056, -0.25, 0.118, -0.52, -0.64, 0.2, 1, 0.87, 0.4];
const low: Pose = [0.239, -0.377, 0.092, 0.31, -1, 0.14, 0.04, 0.36, 0.28];
const down: Pose = [0.05, -0.465, 0.076, 0.02, -1, 0.05, 0.13, 0.33, 0.34];
const open: Pose = [0.501, 0.009, 0.05, 1, 0.06, 0.04, 0.04, 0.15, 0.38];
const fall: Pose = [0.456, -0.126, 0.08, 0.73, -0.7, 0.1, 0.06, 0.2, 0.44];
const arc: Pose = [0.402, 0.285, 0.087, 0.98, 0.22, 0.17, 0.035, 0.24, 0.85];
const star: Pose = [0.064, 0.478, 0.059, 0.045, 0.98, 0.12, 0.045, 0.31, 0.07];
const snap: Pose = [0.103, 0.179, 0.169, 0.3, 1, 0.28, 0.95, 0.97, 0.37];
const salute: Pose = [0.032, 0.176, 0.13, -0.62, 0.75, 0.19, 0.04, 1, 0.15];
const cross: Pose = [-0.315, -0.097, 0.245, -1, 0.04, 0.12, 0.07, 0.24, 0.37];
const across: Pose = [-0.435, 0.025, 0.25, -1, 0.055, 0.1, 0.04, 0.28, 0.34];
const reach: Pose = [0.02, -0.048, 0.47, 0.24, -0.24, 1, 0.12, 0.22, 0.27];
const scoop: Pose = [-0.09, -0.2, 0.363, -0.75, 0.12, 0.66, 0.11, 0.43, 0.55];
const fold: Pose = [-0.164, -0.18, 0.257, -0.61, 0.72, 0.31, 0.12, 0.51, 0.1];
const pop: Pose = [0.191, 0.016, 0.236, 0.15, 0.96, 0.14, 0.07, 0.51, 0.14];
const jab: Pose = [-0.01, 0.032, 0.461, -0.2, 0.08, 1, 0.79, 0.63, 0.45];

const keys: Key[] = [
  [0, scoop, waist, 0.42, 0.32, -0.06, 0.96, 0.3],
  [0.34, reach, waist, 0.13, 0.12, 0.05, 0.8, 0],
  [0.72, fall, waist, -0.2, -0.16, 0.15, 0.52, -0.36],
  [1, open, waist, -0.34, -0.26, 0.16, 0.22, -0.55],
  [1.52, arc, waist, -0.51, -0.42, 0.09, 0, -0.84],
  [1.82, arc, waist, -0.44, -0.44, 0.07, 0.05, -0.91],
  [2.26, snap, fist, -0.09, -0.45, -0.03, 0.74, -0.48],
  [2.55, fist, down, 0.14, -0.44, -0.15, 1, -0.42],
  [3, fall, low, -0.54, -0.23, -0.093, 0.23, -0.44],
  [3.47, low, fold, -0.72, 0.03, -0.1, 0.73, 0.19],
  [4, waist, across, -0.49, -0.21, 0.12, 0.97, -0.44],
  [4.4, waist, reach, -0.08, -0.04, -0.02, 0.8, 0],
  [5, waist, open, 0.29, 0.26, -0.15, 0.25, 0.59],
  [5.54, waist, arc, 0.53, 0.39, -0.08, 0, 0.83],
  [5.8, waist, arc, 0.55, 0.39, -0.06, 0.08, 0.88],
  [6.24, fist, snap, 0.14, 0.3, 0.03, 0.65, 0.39],
  [6.62, down, fist, -0.07, 0.18, 0.13, 0.94, 0],
  [7, low, fall, 0.47, 0.2, 0.04, 0.43, 0.3],
  [7.6, fold, scoop, 0.38, -0.15, 0.14, 0.62, -0.2],
  [8, cross, fold, -0.4, -0.25, 0.21, 0.79, -0.44],
  [8.52, scoop, pop, -0.55, 0.09, 0.16, 0.62, 0.34],
  [9, open, open, 0.03, 0.17, -0.14, 0.12, 0.18],
  [9.47, open, open, 0.45, 0.04, -0.17, 0.09, 0],
  [10, open, open, -0.36, -0.14, 0.16, 0.27, -0.16],
  [10.56, low, fall, -0.54, -0.22, 0.2, 0.76, -0.38],
  [11, waist, pop, -0.27, -0.09, 0.065, 0.53, 0],
  [11.53, waist, fist, 0.24, 0.16, -0.05, 0.28, 0.15],
  [12, fist, waist, 0.73, 0.24, -0.06, 0.11, 0],
  [13, waist, waist, -0.75, -0.23, 0.077, 0.52, -0.1],
  [14, waist, waist, 0.77, 0.23, -0.06, 0.18, 0.1],
  [15, waist, waist, -0.72, -0.21, 0.082, 0.49, -0.12],
  [15.6, low, low, 0, 0, 0, 1, 0],
  [16, star, waist, -0.36, -0.12, 0.14, 0.08, -0.3],
  [16.53, arc, waist, -0.4, 0.06, 0.12, 0.23, 0],
  [17, across, fist, 0.35, 0.42, -0.14, 0.59, 0.62],
  [17.5, across, reach, 0.57, 0.37, -0.13, 0.48, 0.48],
  [18, salute, waist, 0.28, 0.07, 0.04, 0.19, 0.04],
  [18.4, salute, waist, -0.06, -0.06, 0.13, 0.22, -0.06],
  [19, open, waist, -0.62, -0.28, 0.14, 0.27, -0.4],
  [19.65, low, scoop, -0.22, -0.1, 0.05, 0.75, 0],
  [20, waist, star, 0.28, 0.13, -0.15, 0.09, 0.34],
  [20.56, waist, arc, 0.48, -0.09, -0.1, 0.19, 0],
  [21, fist, across, -0.24, -0.4, 0.12, 0.58, -0.61],
  [21.45, reach, across, -0.53, -0.36, 0.17, 0.48, -0.5],
  [22, waist, salute, -0.17, 0.08, -0.13, 0.15, 0.04],
  [22.4, waist, salute, 0.06, 0.11, -0.13, 0.24, 0.08],
  [23, waist, open, 0.64, 0.29, -0.14, 0.25, 0.4],
  [23.62, fold, low, 0.17, 0.11, -0.01, 0.69, 0],
  [24, jab, fist, -0.41, -0.15, 0.07, 0.6, -0.06],
  [24.6, snap, fist, -0.52, -0.13, 0.15, 0.16, -0.2],
  [25, fist, jab, 0.4, 0.17, -0.07, 0.58, 0.09],
  [25.6, fist, snap, 0.54, 0.16, -0.12, 0.2, 0.19],
  [26, fold, cross, 0.02, 0, 0.05, 0.84, 0],
  [26.54, pop, pop, 0, 0, 0, 0.35, 0],
  [27, open, open, 0, 0, 0, 0.05, 0],
  [27.67, fall, fall, -0.47, -0.16, 0.11, 0.49, -0.29],
  [28, fist, waist, -0.71, -0.23, 0.07, 0.38, -0.2],
  [29, waist, fist, 0.73, 0.24, -0.13, 0.15, 0.12],
  [30, waist, waist, -0.73, -0.22, 0.06, 0.53, -0.08],
  [31, low, waist, 0.58, 0.22, -0.03, 0.37, 0.2],
  [32, scoop, waist, 0.42, 0.32, -0.06, 0.96, 0.3],
];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function bendLimb({ upper, lower, hand, reach }: Limb, scale: number) {
  upper.getWorldPosition(pivot);
  const a = reach[0] * scale,
    b = reach[1] * scale;
  const length = Math.min(axis.length(), a + b - 0.0004);
  axis.normalize();
  wrist.copy(pivot).addScaledVector(axis, length);
  const along = (a * a + length * length - b * b) / (2 * length);
  side.copy(pole).addScaledVector(axis, -pole.dot(axis)).normalize();
  elbow
    .copy(pivot)
    .addScaledVector(axis, along)
    .addScaledVector(side, Math.sqrt(Math.max(0, a * a - along * along)));
  point(upper, lower, delta.subVectors(elbow, pivot));
  lower.getWorldPosition(elbow);
  point(lower, hand, delta.subVectors(wrist, elbow));
}
function solve(arm: Arm, scale: number, from: Pose, to: Pose, t: number) {
  const { hand, fingers, s } = arm;
  const v = (i: PoseField) => mix(from[i], to[i], t);
  axis
    .set(s * v(0), v(1), v(2))
    .applyQuaternion(chestRotation)
    .multiplyScalar(scale);
  pole.set(s * v(7), -0.92, -0.62).applyQuaternion(chestRotation);
  bendLimb(arm, scale);
  // Use the index and little knuckles to orient each palm as well as the wrist.
  const finger = knuckle(fingers[1]);
  target
    .set(s * v(3), v(4), v(5))
    .normalize()
    .applyQuaternion(chestRotation);
  parentOf(hand).getWorldQuaternion(parent);
  rotation.setFromUnitVectors(axis.copy(finger.position).normalize(), target);
  side.subVectors(knuckle(fingers[0]).position, knuckle(fingers[3]).position).applyQuaternion(rotation);
  side.addScaledVector(target, -side.dot(target)).normalize();
  normal
    .set(s * 0.13, -v(8), 1)
    .normalize()
    .applyQuaternion(chestRotation);
  axis.crossVectors(target, normal).normalize().multiplyScalar(-s);
  const turn = Math.atan2(pivot.crossVectors(side, axis).dot(target), side.dot(axis));
  hand.quaternion.copy(parent.invert()).multiply(parent.setFromAxisAngle(target, turn)).multiply(rotation);
  fingers.forEach((chain, j) => {
    chain.forEach((joint, k) => {
      if (joint)
        joint.rotation.set(
          0,
          (j - 1.5) * 0.049 * s * Number(k === 0),
          s * (0.044 + v(6) * 1.04) * (k === 0 ? 0.79 : 1),
        );
    });
  });
}

export function duet(b: Bone, finger: MaybeBone, rig: Object3D): (beat: number, scale: number) => number {
  const hips = b('hips'),
    rest = hips.position.clone();
  const legs = (['left', 'right'] as const).map((name): Leg => {
    const upper = b(`${name}UpperLeg`),
      lower = b(`${name}LowerLeg`),
      hand = b(`${name}Foot`);
    const ankle = rig.worldToLocal(hand.getWorldPosition(V()));
    const s = Math.sign(ankle.x);
    ankle.x = s * 0.154;
    return {
      upper,
      lower,
      hand,
      ankle,
      s,
      base: hand.getWorldQuaternion(Q()),
      reach: [lower.position.length(), hand.position.length()],
    };
  });
  const arms = (['left', 'right'] as const).map((name): Arm => {
    const upper = b(`${name}UpperArm`),
      lower = b(`${name}LowerArm`),
      hand = b(`${name}Hand`);
    const chain = (f: 'Index' | 'Middle' | 'Ring' | 'Little'): Chain => [
      finger(`${name}${f}Proximal`),
      finger(`${name}${f}Intermediate`),
      finger(`${name}${f}Distal`),
    ];
    const fingers = [chain('Index'), chain('Middle'), chain('Ring'), chain('Little')] as const;
    return {
      upper,
      lower,
      hand,
      fingers,
      s: Math.sign(hand.getWorldPosition(pivot).x),
      reach: [lower.position.length(), hand.position.length()],
    };
  });
  return (beat, scale) => {
    const phase = beat % 32;
    const next = keys.findIndex((key) => key[0] > phase);
    const a = keys[next - 1],
      z = keys[next];
    if (!a || !z) throw new Error(`No key around beat ${phase}`);
    const u = (phase - a[0]) / (z[0] - a[0]);
    const t = mix(u, u * u * (3 - 2 * u), 0.82);
    const get = (i: 3 | 4 | 5 | 6 | 7) => mix(a[i], z[i], t);
    const shift = get(3),
      turn = get(4),
      lean = get(5),
      bend = get(6);
    const pulse = 0.5 + 0.5 * Math.cos(phase * 2 * Math.PI - 0.24);
    hips.position.copy(rest);
    hips.position.x -= 0.115 * shift;
    hips.position.y -= 0.036 + 0.064 * bend + 0.014 * pulse;
    hips.rotation.set(-0.035, 0.56 * turn, 0.088 * shift);
    b('spine').rotation.set(0.027, 0.24 * turn, lean * 0.69 - 0.044 * shift);
    b('chest').rotation.set(-0.025, 0.21 * turn, lean * 0.41);
    b('neck').rotation.set(0, 0, -0.15 * lean);
    b('head').rotation.set(0, 0, -0.37 * lean + 0.032 * Math.sin(Math.PI * phase));
    // Plant both feet in rig space. Let the unweighted heel come up on a shift.
    for (const leg of legs) {
      const { s, upper, hand, ankle, base } = leg;
      const lift = Math.max(0, -shift * s) ** 2;
      rig.localToWorld(axis.copy(ankle));
      axis.y += 0.042 * lift * scale;
      axis.sub(upper.getWorldPosition(pivot));
      pole.set(s * 0.33 + turn, 0.08, 1).applyQuaternion(rig.quaternion);
      bendLimb(leg, scale);
      rotation.setFromEuler(new Euler(lift * 0.25, s * 0.15, 0)).multiply(base);
      hand.quaternion
        .copy(parentOf(hand).getWorldQuaternion(parent).invert())
        .multiply(rig.quaternion)
        .multiply(rotation);
    }
    parentOf(b('neck')).getWorldQuaternion(chestRotation).multiply(flip);
    for (const arm of arms) {
      const i = arm.s === -1 ? 1 : 2;
      solve(arm, scale, a[i], z[i], t);
    }
    return get(7);
  };
}
