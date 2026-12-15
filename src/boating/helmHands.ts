import * as THREE from 'three';
import { assetRoot } from '../shared/assetRoot';
import { loadModel } from '../shared/activityAssets';

type DigitBones = Record<string, [number[], number[]]>;
export interface HelmGrip {
  held: THREE.Vector3;
  way: THREE.Vector3;
  face: THREE.Vector3;
  curls: number[][];
  bases?: THREE.Quaternion[];
  thumbs: THREE.Quaternion[];
}
type EncodedGrip = { held: number[]; way: number[]; face: number[]; curls: number[][]; bases?: number[][]; thumbs: number[][] };

function readGrip(grip: EncodedGrip): HelmGrip {
  return {
    held: new THREE.Vector3().fromArray(grip.held),
    way: new THREE.Vector3().fromArray(grip.way),
    face: new THREE.Vector3().fromArray(grip.face),
    curls: grip.curls,
    bases: grip.bases?.map(q => new THREE.Quaternion().fromArray(q).normalize()),
    thumbs: grip.thumbs.map(q => new THREE.Quaternion().fromArray(q).normalize()),
  };
}

export interface HelmHands {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  joints: string[];
  digits: DigitBones;
  grips: Record<'L' | 'R', HelmGrip>;
  throttle?: HelmGrip;
}

let cached: Promise<HelmHands> | undefined;

export function loadHelmHands() {
  cached ??= loadModel(`${assetRoot}/boats/runabout-hands.glb.gz`)
    .then(asset => {
      let skin: THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined;
      let digits: DigitBones | undefined;
      let written: Record<'L' | 'R', EncodedGrip> & { throttle?: EncodedGrip } | undefined;
      asset.scene.traverse(node => {
        if (node instanceof THREE.SkinnedMesh) skin = node;
        if (node.userData.helmGrips) written = JSON.parse(node.userData.helmGrips);
        if (node.userData.helmDigits) digits = JSON.parse(node.userData.helmDigits);
      });
      if (!written?.L || !written.R || !skin?.material.map || !digits?.thumb3_L || !digits.thumb3_R) throw new Error('Incomplete helm hand asset');
      const joints = skin.skeleton.bones.map(bone => bone.name);
      const throttle = written.throttle && readGrip(written.throttle);
      return {geometry: skin.geometry, material: skin.material, joints, digits, grips: {L: readGrip(written.L), R: readGrip(written.R)}, throttle};
    }).catch(error => { cached = undefined; throw error; });
  return cached;
}

export function fitHandSurface(asset: HelmHands, skeleton: THREE.Skeleton, skinTone: THREE.Color) {
  const slots = asset.joints.map(name => skeleton.bones.findIndex(bone => bone.name === name));
  if (slots.includes(-1)) throw new Error('Unknown helm hand joint');
  const geometry = asset.geometry.clone();
  const original = geometry.getAttribute('skinIndex');
  const remapped = new Uint16Array(original.count * 4);
  for (let i = 0; i < original.count; i++) {
    for (let k = 0; k < 4; k++) remapped[i * 4 + k] = slots[original.getComponent(i, k)];
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(remapped, 4));
  const material = asset.material.clone();
  const neutral = new THREE.Color('#ca9b82');
  material.color.setRGB(skinTone.r / neutral.r, skinTone.g / neutral.g, skinTone.b / neutral.b);
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'helm bare hands';
  mesh.bind(skeleton, new THREE.Matrix4());
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  return mesh;
}

export function shadeHelmContact(figure: THREE.Group, pivot: THREE.Vector3, axis: THREE.Vector3, rim: THREE.Vector3, throttle: THREE.Vector3) {
  const mesh = figure.getObjectByName('helm bare hands');
  if (!(mesh instanceof THREE.SkinnedMesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
  const center = pivot.clone().addScaledVector(axis,rim.dot(axis));
  const radius = rim.clone().add(pivot).distanceTo(center);
  const helmCenter = {value: new THREE.Vector3()}, helmAxis = {value: new THREE.Vector3()};
  const leverCenter = {value: new THREE.Vector3()}, leverAxis = {value: new THREE.Vector3()};
  const view = new THREE.Matrix4();
  mesh.onBeforeRender = (_renderer,_scene,camera) => {
    view.multiplyMatrices(camera.matrixWorldInverse,figure.matrixWorld);
    helmCenter.value.copy(center).applyMatrix4(view);
    helmAxis.value.copy(axis).transformDirection(view);
    leverCenter.value.copy(throttle).applyMatrix4(view);
    leverAxis.value.set(0,0,1).transformDirection(view);
  };
  mesh.material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{helmCenter,helmAxis,leverCenter,leverAxis,helmRadius: {value: radius}});
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      uniform vec3 helmCenter, helmAxis, leverCenter, leverAxis;
      uniform float helmRadius;
      float gripOcclusion(vec3 toGrip, vec3 facing, float radius) {
        float distanceToGrip = max(length(toGrip),.001);
        float inward = smoothstep(-.35,.75,dot(facing,toGrip / distanceToGrip));
        return .70 * inward * pow(radius / max(distanceToGrip,radius),2.);
      }
    `).replace('#include <aomap_fragment>', `#include <aomap_fragment>
      vec3 fromHub = -vViewPosition - helmCenter;
      vec3 inPlane = fromHub - helmAxis * dot(fromHub,helmAxis);
      vec3 toLeather = inPlane * (helmRadius / max(length(inPlane),.0001)) - fromHub;
      vec3 fromLever = -vViewPosition - leverCenter;
      vec3 toHandle = leverAxis * clamp(dot(fromLever,leverAxis),-.039,.039) - fromLever;
      float covered = max(gripOcclusion(toLeather,normal,.0145),gripOcclusion(toHandle,normal,.019));
      reflectedLight.indirectDiffuse *= 1. - covered;
      reflectedLight.indirectSpecular *= 1. - .65 * covered;
    `);
  };
  mesh.material.needsUpdate = true;
}
