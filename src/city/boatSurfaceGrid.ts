import * as THREE from 'three';

const step = 3/32;
const radius = 72;
const levels = 6;
const outerStride = 2**(levels-1);
const period = outerStride*step;

export function gridCentre(metres:number) {
  return Math.round(metres/period)*period;
}

export function surfaceBuffers() {
  const positions:number[] = [], indices:number[] = [];
  const vertices = new Map<number,number>();
  const edge = outerStride*radius;
  const vertex = (x:number,z:number) => {
    const key = (x+edge)*2*(4*edge+1)+2*(z+edge);
    const existing = vertices.get(key);
    if (existing !== undefined) return existing;
    const index = positions.length/3;
    positions.push(x*step,0,z*step);
    vertices.set(key,index);
    return index;
  };

  function ring(stride:number, inner:number, limit:number) {
    const half = stride/2;
    for (let z=-limit; z<limit; z+=stride) for (let x=-limit; x<limit; x+=stride) {
      const right = x+stride, bottom = z+stride;
      if (x>=-inner && right<=inner && z>=-inner && bottom<=inner) continue;
      const a = vertex(x,z), b = vertex(x,bottom), c = vertex(right,bottom), d = vertex(right,z);
      const joinX = inner>0 && z>=-inner && bottom<=inner;
      const joinZ = inner>0 && x>=-inner && right<=inner;
      if (joinX && x===inner) {
        const mid = vertex(x,z+half);
        indices.push(a,mid,d,mid,b,d);
      } else if (joinZ && z===inner) {
        const mid = vertex(x+half,z);
        indices.push(a,b,mid,mid,b,d);
      } else indices.push(a,b,d);
      if (joinX && right===-inner) {
        const mid = vertex(right,z+half);
        indices.push(b,c,mid,b,mid,d);
      } else if (joinZ && bottom===-inner) {
        const mid = vertex(x+half,bottom);
        indices.push(b,mid,d,mid,c,d);
      } else indices.push(b,c,d);
    }
  }
  ring(1,0,radius);
  ring(2,radius,radius*2);
  const outerStart = indices.length;
  for (let stride=4; stride<=outerStride; stride*=2) ring(stride,radius*stride/2,radius*stride);
  const standardEnd = indices.length;
  ring(.5,0,40);
  ring(1,40,108);
  ring(2,108,radius*2);
  const normals = new Float32Array(positions.length);
  for (let i=1;i<normals.length;i+=3) normals[i] = 1;
  return {
    vertices:new Float32Array(positions), normals, indices:new Uint32Array(indices),
    ranges:new Uint32Array([standardEnd,outerStart]),
  };
}

export function createSurfaceGrid({ vertices, normals, indices, ranges } = surfaceBuffers()) {
  const grid = new THREE.BufferGeometry();
  grid.setAttribute('position',new THREE.BufferAttribute(vertices,3));
  grid.setAttribute('normal',new THREE.BufferAttribute(normals,3));
  grid.setIndex(new THREE.BufferAttribute(indices,1));
  const [standardEnd,outerStart] = ranges;
  function focusStern(enabled:boolean) {
    if (enabled) grid.setDrawRange(outerStart,indices.length-outerStart);
    else grid.setDrawRange(0,standardEnd);
  }
  focusStern(false);
  return Object.assign(grid,{focusStern});
}
