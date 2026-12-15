import * as THREE from 'three';

export function bridgeSections(geometry: THREE.BufferGeometry) {
  const index = geometry.index!;
  const bounds = geometry.boundingBox!;
  const size = bounds.getSize(new THREE.Vector3());
  const axis = size.x > size.z ? 0 : 2;
  const span = 36;
  const count = Math.ceil(size.getComponent(axis) / span);
  if (count < 2 || index.count < 30000) return [geometry];

  const positions = geometry.getAttribute('position');
  const start = bounds.min.getComponent(axis);
  const sections = new Uint32Array(index.count / 3);
  const lengths = new Uint32Array(count);
  for (let i = 0; i < index.count; i += 3) {
    const centre = (positions.getComponent(index.getX(i), axis)
      + positions.getComponent(index.getX(i + 1), axis)
      + positions.getComponent(index.getX(i + 2), axis)) / 3;
    const section = THREE.MathUtils.clamp(Math.floor((centre - start) / span), 0, count - 1);
    sections[i / 3] = section;
    lengths[section] += 3;
  }

  const parts = Array.from(lengths, length => {
    const part = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) part.setAttribute(name, attribute);
    part.setIndex(new THREE.BufferAttribute(new Uint32Array(length), 1));
    part.boundingBox = new THREE.Box3();
    return part;
  });
  lengths.fill(0);
  const vertex = new THREE.Vector3();
  for (let i = 0; i < index.count; i += 3) {
    const section = sections[i / 3];
    const part = parts[section];
    for (let j = i; j < i + 3; j++) {
      const id = index.getX(j);
      part.index!.setX(lengths[section]++, id);
      part.boundingBox!.expandByPoint(vertex.fromBufferAttribute(positions, id));
    }
  }
  for (const part of parts) part.boundingSphere = part.boundingBox!.getBoundingSphere(new THREE.Sphere());
  return parts.filter(part => part.index!.count > 0);
}
