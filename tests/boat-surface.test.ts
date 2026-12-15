import assert from 'node:assert/strict';
import { createSurfaceGrid, gridCentre } from '../src/water/boatSurfaceGrid.ts';

const grid = createSurfaceGrid();
const vertices = grid.getAttribute('position');
const indices = grid.getIndex()!;
grid.computeBoundingBox();
const reach = grid.boundingBox!.max.x;
const stride = gridCentre(3)-gridCentre(0);

for (const stern of [false,true,false]) {
  grid.focusStern(stern);
  const { start,count } = grid.drawRange;
  const edges = new Map<number,number>();
  let area = 0;
  function connect(i:number,j:number) {
    const id = Math.min(i,j)*vertices.count+Math.max(i,j);
    edges.set(id,(edges.get(id)??0)+1);
  }

  for (let i=start; i<start+count; i+=3) {
    const a = indices.getX(i), b = indices.getX(i+1), c = indices.getX(i+2);
    const x = vertices.getX(a), z = vertices.getZ(a);
    const triangle = (vertices.getZ(b)-z)*(vertices.getX(c)-x)-(vertices.getX(b)-x)*(vertices.getZ(c)-z);
    assert.equal(vertices.getY(a),0);
    assert.equal(grid.getAttribute('normal').getY(a),1);
    if (Math.max(Math.abs(x),Math.abs(z))<3.5) assert.equal(triangle,(stern ? 3/64 : 3/32)**2);
    if (Math.max(Math.abs(x),Math.abs(z)) < (stern ? 9.95 : 6.6)) assert.ok(triangle<=(3/32)**2);
    assert.ok(triangle>0,'The surface faces up');
    area += triangle*.5;
    connect(a,b);
    connect(b,c);
    connect(c,a);
  }
  assert.equal(area,4*reach*reach);
  assert.ok(reach>=195+stride/2);
  for (const [edge,count] of edges) {
    const a = Math.floor(edge/vertices.count), b = edge%vertices.count;
    const boundary = Math.abs(vertices.getX(a)+vertices.getX(b))===2*reach ||
      Math.abs(vertices.getZ(a)+vertices.getZ(b))===2*reach;
    assert.equal(count,boundary?1:2,'Adjacent rings share all their edges');
  }
  console.log({ stern, vertices:vertices.count, triangles:count/3, reach, area });
}

for (const position of [-1105.7,-4,-1.51,0,1.51,203,655.5]) {
  const snap = gridCentre(position);
  assert.ok(Math.abs(snap-position)<=stride/2);
  assert.equal(Math.abs(snap%stride),0);
}
grid.dispose();
