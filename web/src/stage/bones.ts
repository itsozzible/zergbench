import type { Object3D } from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';

export function parentOf(node: Object3D): Object3D {
  if (!node.parent) throw new Error(`${node.name} has no parent`);
  return node.parent;
}
export function boneOf(vrm: VRM, raw: boolean) {
  return (key: VRMHumanBoneName): Object3D => {
    const node = raw ? vrm.humanoid.getRawBoneNode(key) : vrm.humanoid.getNormalizedBoneNode(key);
    if (!node) throw new Error(`Missing ${key} bone`);
    return node;
  };
}
