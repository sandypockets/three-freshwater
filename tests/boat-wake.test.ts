import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Boat, BOATS } from '../src/boating/boat.ts';
import type { BoatModel } from '../src/boating/boatModel.ts';
import { chineLoad, flightTime } from '../src/boating/boatEncounter.ts';
import { riverHeight } from '../src/waves/boatSwell.ts';
import { waterHeight } from '../src/waves/diveWaves.ts';
import { createWake } from '../src/wakes/boatWake.ts';
import { wetLineUniforms } from '../src/boating/runaboutWetLine.ts';
import { cockpitUniforms } from '../src/boating/runaboutInterior.ts';
import { hullCut } from '../src/water/surfaces.ts';

const lift = 2.4;
const flatFlight = flightTime(0,0,0,4,lift,-2,1,0,()=>0);
assert.ok(Math.abs(flatFlight-2*lift/9.81)<1e-6);
assert.ok(flightTime(0,0,0,4,lift,-2,1,0,()=>.16)<flatFlight,'A crest intercepts spray early');
assert.ok(flightTime(0,0,0,4,lift,-2,1,0,()=>-.16)>flatFlight,'Spray travels farther over a trough');

let energy = 0, baseEnergy = 0;
for (let i=0; i<600; i++) {
  const x = 203-i*.53, z = 665+i*.12, time = i/30;
  assert.equal(riverHeight(x,z,time,.22),waterHeight(x,z,time,.22));
  const river = riverHeight(x,z,time,.78);
  assert.ok(Math.abs(river)<.32);
  energy += river*river;
  baseEnergy += waterHeight(x,z,time,.78)**2;
}
assert.ok(energy>baseEnergy,'The exposed river has more swell along the main span');

const scene = new THREE.Scene(), wake = createWake(scene, 2), light = new THREE.Color(1, 1, 1);
const trail = scene.getObjectByName('boat-wake') as THREE.Mesh;
const foam = scene.getObjectByName('boat-hull-foam') as THREE.Mesh;
const eddies = scene.getObjectByName('boat-eddies') as THREE.InstancedMesh;
const drops = scene.getObjectByName('boat-spray') as THREE.Points;
const sprayFan = scene.getObjectByName('boat-breaking-spray') as THREE.Points;
const mist = scene.getObjectByName('boat-wind-mist') as THREE.Mesh<THREE.InstancedBufferGeometry>;
const sheet = scene.getObjectByName('boat-chine-sheet') as THREE.Mesh;

for (const spec of BOATS) {
  const boat = new Boat(spec), dt = 1 / 60;
  const meta = JSON.parse(readFileSync(new URL(`../public/assets/freshwater/boats/${spec.id}.json`, import.meta.url), 'utf8'));
  const model = { meta, authored: true, outline: [] } as unknown as BoatModel;
  const tick = (wet = true, chamber?: (x: number, z: number) => number) => wake.update(boat, model, dt, light, 800, wet, chamber);
  boat.place(200, 300, 0, 0);
  boat.immersed = .2;
  wake.clear();
  tick();
  assert.equal(trail.geometry.drawRange.count, 0);
  assert.ok(foam.geometry.drawRange.count > 0);
  assert.equal(hullCut.count.value > 0, spec.id !== 'pontoon');
  assert.equal(cockpitUniforms.cockpitActive.value, spec.id === 'runabout');
  boat.velocity.x = spec.engine ? 13 : 2;
  boat.churn = Number(!!spec.engine);
  boat.spray = Number(!!spec.engine);
  let sternOffset = NaN;
  for (let i = 0; i < 200; i++) {
    boat.position.x += boat.velocity.x * dt;
    tick();
    if (i > 50) {
      const a = trail.geometry.getAttribute('position');
      const offset = a.getX(2) - boat.position.x;
      assert.ok(offset > spec.hull.aft - .05 && offset < spec.hull.aft + 1.2);
      if (!Number.isFinite(sternOffset)) sternOffset = offset;
      assert.ok(Math.abs(offset - sternOffset) < .001, 'The live wake reaches the hull between samples');
    }
  }
  assert.ok(trail.geometry.drawRange.count > 0);
  assert.equal(drops.geometry.drawRange.count > 0, !!spec.engine);
  assert.equal(mist.geometry.instanceCount>0,spec.id==='runabout','Only speedboat spray carries a windblown mist');
  const sources = sprayFan.geometry.getAttribute('launch');
  const {start,count} = sprayFan.geometry.drawRange;
  const order = sprayFan.geometry.getIndex();
  const sides = Array.from({length:count},(_,i)=>sources.getX(order?.getX(start+i) ?? start+i));
  const drifts = sprayFan.geometry.getAttribute('drift');
  let sternDrops = 0;
  for (let i=start;i<start+count;i++) {
    const index = order?.getX(i) ?? i;
    const width = drifts.getW(index);
    assert.ok(width>=0 && width<.21);
    if (width>0) sternDrops++;
  }
  assert.equal(sternDrops>0,spec.id==='pontoon','Only stern spray on the pontoon uses a fragment width');
  if (spec.engine) {
    assert.ok(Math.min(...sides) < -spec.beam * .25 && Math.max(...sides) > spec.beam * .25, 'Spray reaches the outside of both sides of a motorboat');
  } else assert.equal(sides.length, 0);
  assert.equal(sheet.geometry.drawRange.count > 0, !!spec.engine, 'Both motorboats throw sheets when underway');
  if (spec.id==='pontoon') {
    const tubes = wake.sources.pontoon;
    assert.equal(tubes.sections.length,3);
    for (let i=0;i<3;i++) {
      const section = tubes.sections[i], profile = meta.tubes[i];
      assert.equal(section.y,profile.stern);
      assert.ok(section.x>profile.nose_start && section.x<profile.tip,'The nose meets the surface inside its curved profile');
      assert.ok(Math.abs(section.z+profile.y)<.001 && section.w>.3 && section.w<=profile.radius);
      assert.ok(tubes.loads.getComponent(i)>0);
      const end = tubes.exits[i];
      assert.equal(end.x,profile.stern);
      assert.ok(Math.abs(end.y+profile.y)<.001 && end.z>.3 && end.w>0,'Spray leaves the wet width of the end cap');
    }
    const outer = Math.abs(tubes.sections[0].z);
    const half = tubes.roots.length/2;
    for (const rim of [tubes.roots.slice(0,half),tubes.roots.slice(half)]) {
      assert.ok(rim.every(p=>p.x>0 && Math.abs(p.z)>outer),'The sheets start on the outside of the forward tubes');
      assert.ok(Math.abs(rim[0].z)>1.2 && Math.abs(rim.at(-1)!.z)<1.2,'The spray follows each tapered nose');
    }
    const motor = trail.geometry.getAttribute('motorFlow'), flow = trail.geometry.getAttribute('flow');
    boat.throttle = boat.churn = .36;
    boat.steer = .31;
    boat.position.x += boat.velocity.x*dt;
    tick();
    const { hub,axis } = wake.propeller!;
    const distance = meta.parts.motor.pivot[0]-meta.parts.prop.pivot[0];
    assert.ok(Math.abs(axis.z-Math.sin(boat.steer))<1e-6);
    assert.ok(Math.abs(hub.z-boat.position.z+distance*axis.z)<1e-5);
    assert.ok(Math.abs(hub.y-boat.level-meta.parts.prop.pivot[2])<1e-6);
    assert.ok(motor.getY(2)<-.28 && motor.getZ(2)>.9 && motor.getX(2)<-.1,'A steered pontoon carries its motor position into the trail');
    assert.ok(Math.abs(tubes.thrust.value-.6)<1e-6 && flow.getY(2)>.35);
    const ribbons = sheet.geometry.getAttribute('sheet');
    const newest = sheet.geometry.getAttribute('launch');
    const layers = new Set<number>();
    for (let i=0;i<newest.count && newest.getW(i)===newest.getW(0);i++) {
      if (ribbons.getX(i)>1 && ribbons.getW(i)>0) layers.add(Math.floor(ribbons.getX(i)));
    }
    assert.equal(layers.size,10,'Both channels, the six rim edges and both sides of the motor shed spray');
    for (const gap of tubes.channels) {
      assert.ok(gap.z>.14 && gap.z<.18 && gap.w>.9);
      assert.ok(Math.abs(Math.abs(gap.y)-outer*.5)<.01,'Each stream begins between two tubes');
    }
    boat.throttle = 0;
    tick();
    assert.equal(tubes.thrust.value,0);
    assert.equal(flow.getY(2),0,'Coasting leaves the tube wake without creating a propeller jet');
    boat.throttle = -.36;
    tick();
    assert.ok(tubes.thrust.value<0 && flow.getY(2)===0,'Braking redirects the thrust under the stern');
    boat.steer = boat.throttle = 0;
    boat.velocity.z = 1.5;
    tick();
    assert.ok(tubes.exits[2].w>tubes.exits[0].w);
    assert.ok(tubes.loads.z>tubes.loads.x,'Side slip loads the approaching tube');
    boat.velocity.z = 0;
    const before = tubes.sections.map(p=>p.x);
    wake.update(boat,model,dt,light,800,true,undefined,(_x,z)=>.09*(z-boat.position.z));
    assert.ok(tubes.sections[0].x<before[0] && tubes.sections[2].x>before[2],'Waves move the two entry points independently');
    tick(false);
    assert.equal(tubes.loads.lengthSq(),0,'A dry boat leaves no pressure');
    assert.ok(tubes.exits.every(end=>end.w===0) && !wake.propeller && tubes.outboard.lengthSq()===0);
    assert.ok(tubes.roots.every(p=>p.w===0),'Dry tubes cannot launch new sheets');
    tick();
  }
  if (spec.id === 'runabout') {
    const release = wake.release!;
    assert.ok(release.widths.x>.45 && release.widths.y>.45);
    const launchSpeed = release.speeds.x;
    boat.velocity.x = 21;
    tick();
    assert.ok(wake.release!.speeds.x>launchSpeed,'The lateral exit speed responds above the old spread limit');
    boat.velocity.x = 13;
    boat.velocity.z = 1.5;
    tick();
    assert.ok(wake.release!.speeds.y>wake.release!.speeds.x,'A sliding hull pushes the two sides differently');
    boat.velocity.z = 0;
    const rising = chineLoad(boat,x=>.12*x,boat.position.x,boat.position.z);
    const falling = chineLoad(boat,x=>-.12*x,boat.position.x,boat.position.z);
    assert.ok(rising>1 && falling<1,'Chines load up when crossing the rising face of a wave');
    const origins = sprayFan.geometry.getAttribute('position');
    const latest = Array.from({ length: sides.length }, (_, i) => i).reduce((a,b) => sources.getW(b)>sources.getW(a) ? b : a);
    const emitted = new THREE.Vector3().fromBufferAttribute(origins,latest);
    assert.ok(Math.abs(emitted.z-boat.position.z)<spec.beam && Math.abs(emitted.x-boat.position.x)<spec.length);
    boat.position.x += boat.velocity.x*dt;
    tick();
    assert.ok(emitted.equals(new THREE.Vector3().fromBufferAttribute(origins,latest)), 'Moving the hull leaves airborne spray at its world-space origin');
    wake.update(boat,model,dt,light,800,true,undefined,() => .07);
    const waterline = foam.geometry.getAttribute('position');
    const sprayRoot = sheet.geometry.getAttribute('position');
    const rim = foam.geometry.getAttribute('sprayRoot');
    const contactRows = Array.from({length:foam.geometry.drawRange.count/6},(_,i)=>i*2);
    assert.ok(contactRows.some(i=>rim.getY(i)>waterline.getY(i)+.11 && Math.abs(rim.getZ(i))>Math.abs(waterline.getZ(i))+.04),
      'The raised lip meets the flared hull outside the resting waterline');
    assert.ok(Math.abs(waterline.getY(0)-.07)<.001, 'Hull contact follows the local swell');
    assert.ok(sprayRoot.getY(0) >= waterline.getY(0), 'The spray sheet leaves the wetted chine');
    assert.ok(wetLineUniforms.followWater.value);
    const film = wetLineUniforms.hullFilm.value[10];
    const before = film.z;
    const sheetTime = sheet.geometry.getAttribute('launch').getW(10);
    const released = new THREE.Vector3().fromBufferAttribute(sprayRoot,10);
    boat.position.x += boat.velocity.x*dt;
    boat.clock += dt;
    wake.update(boat,model,dt,light,800,true,undefined,()=>-.04);
    assert.ok(film.z<before && film.z>film.x+.12,'Wet finish recedes gradually above the falling waterline');
    const times = sheet.geometry.getAttribute('launch');
    const retained = Array.from({length:times.count},(_,i)=>i).some(i=>times.getW(i)===sheetTime &&
      new THREE.Vector3().fromBufferAttribute(sprayRoot,i).equals(released));
    assert.ok(retained,'A moving hull leaves the released sheet at its launch position');
    boat.steer = .32; boat.throttle = .75;
    boat.orientation.setFromAxisAngle(new THREE.Vector3(1,0,0), .18);
    for (let i=0; i<25; i++) { boat.position.x += boat.velocity.x*dt; tick(); }
    const floor = new THREE.Vector3(-1.2,meta.floor.cockpit,-.84);
    const world = boat.point(floor,new THREE.Vector3());
    for (const effect of [trail,foam,eddies,drops,sprayFan,sheet]) {
      const uniforms = (effect.material as THREE.ShaderMaterial).uniforms;
      assert.equal(uniforms.cockpitActive.value,true);
      assert.ok(world.clone().applyMatrix4(uniforms.cockpitLocal.value).distanceTo(floor)<1e-6, effect.name+' follows the banked cockpit');
    }
    assert.ok(cockpitUniforms.cockpitFitted.value);
    const stations = cockpitUniforms.cockpitStation.value, widths = cockpitUniforms.cockpitWidth.value;
    for (const bank of [-.43,.43]) {
      boat.orientation.setFromEuler(new THREE.Euler(bank,.26,-.13));
      tick();
      for (const [x,edge] of [[1.07,.30],[1.55,.25],[2.12,.19],[2.51,.09]]) {
        for (const side of [-1,1]) {
          const point = new THREE.Vector3(x,meta.floor.bow,edge*side);
          const local = boat.point(point,new THREE.Vector3()).applyMatrix4(cockpitUniforms.cockpitLocal.value);
          assert.ok(local.distanceTo(point)<1e-6);
          const i = stations.findIndex(station => station >= local.x);
          const width = widths[i-1].clone().lerp(widths[i],(local.x-stations[i-1])/(stations[i]-stations[i-1]));
          assert.ok(width.y > Math.abs(local.z), 'The bow liner is sealed below the carpet on both sides');
          assert.ok(width.z >= width.y && width.w >= width.z, 'The upper seal follows the flared bow');
        }
      }
    }
    assert.equal(wake.sources.impacts.geometry,sprayFan.geometry,'Landings replay the emitted droplets');
    boat.orientation.setFromAxisAngle(new THREE.Vector3(1,0,0), .18);
    tick();
    const prop = trail.geometry.getAttribute('motorFlow');
    assert.ok(prop.getY(2)<-.24 && prop.getZ(2)>.5 && prop.getW(2)>.30, 'Steering, hub and bank reach the newest wake row');
    boat.steer = -.32;
    for (let i=0; i<20; i++) { boat.position.x += boat.velocity.x*dt; tick(); }
    const section = trail.geometry.getAttribute('section');
    const priorTurn = Array.from({length:40},(_,i)=>5*i+2).find(i=>section.getZ(i)>.38);
    assert.ok(priorTurn && section.getZ(priorTurn)<.5);
    assert.ok(prop.getY(2)>.24 && prop.getY(priorTurn)<-.24, 'Countersteer only bends newly emitted wash');
    boat.throttle = -.5;
    tick();
    assert.equal(trail.geometry.getAttribute('flow').getY(2), 0, 'Reverse thrust while coasting ahead produces no aft jet');
    const drift = eddies.geometry.getAttribute('drift');
    assert.ok(eddies.count>0 && drift.getX(eddies.count-1)>0, 'Reverse propeller boils travel forward');
    boat.orientation.identity(); boat.steer = 0; boat.throttle = 1;
  }
  const oldX = boat.position.x;
  for (let i = 0; i < 120; i++) {
    const angle = i * .007;
    boat.omega.y = -.42;
    boat.orientation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -angle);
    boat.velocity.set(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(spec.engine ? 13 : 2);
    boat.position.addScaledVector(boat.velocity, dt);
    tick();
  }
  assert.ok(boat.position.z > 300);
  const coords = trail.geometry.getAttribute('position'), index = trail.geometry.getIndex()!;
  const drawn = Array.from(index.array.slice(0, trail.geometry.drawRange.count));
  assert.ok(drawn.some(i => coords.getX(i) < oldX && Math.abs(coords.getZ(i) - 300) < .001), 'The old centreline stays on the original straight course');
  tick(true, () => .024);
  assert.ok(Math.abs(coords.getY(2) - .042) < .001, 'Wake rises with the chamber');
  boat.velocity.set(0, 0, 0); boat.churn = boat.spray = 0;
  for (let i = 0; i < 23; i++) wake.update(boat, model, 1, light, 800, false);
  assert.equal(trail.geometry.drawRange.count, 0, 'Detached wake expires');
  assert.equal(foam.geometry.drawRange.count, 0, 'Dry hull emits no foam');
  assert.equal(sprayFan.geometry.drawRange.count, 0, 'Airborne spray expires without new hull contact');
  boat.orientation.identity();
  boat.velocity.x = -2;
  for (let i = 0; i < 45; i++) { boat.position.x -= 2 * dt; tick(); }
  assert.ok(trail.geometry.drawRange.count > 0);
  assert.ok(coords.getX(2) > boat.position.x, 'An astern wake trails from the bow');
  if (spec.id==='pontoon') {
    assert.equal(sprayFan.geometry.drawRange.count+sheet.geometry.drawRange.count,0,'No bow spray when backing up');
  }
  if (spec.paddles) {
    boat.strokes.resting = 0;
    boat.strokes.stern = boat.strokes.bow = .57;
    tick();
    assert.equal(eddies.count, 2, 'Each paddle leaves an eddy at release');
  }
  wake.clear();
  assert.equal(cockpitUniforms.cockpitActive.value,false);
  assert.equal(wetLineUniforms.followWater.value,false);
  assert.equal(mist.geometry.instanceCount,0);
  assert.equal(trail.geometry.drawRange.count + drops.geometry.drawRange.count + sprayFan.geometry.drawRange.count + sheet.geometry.drawRange.count + eddies.count, 0);
  if (spec.id==='pontoon') {
    const {pontoon} = wake.sources;
    assert.equal(pontoon.active,false);
    assert.equal(pontoon.speed.value,0);
    assert.equal(pontoon.loads.lengthSq(),0);
    assert.ok(pontoon.roots.every(p=>p.w===0));
    const emitted = [15,30,60,120].map(fps=>{
      wake.clear();
      boat.place(0,0,0,0);
      boat.immersed = .2;
      boat.velocity.x = 8;
      boat.spray = .64;
      boat.throttle = boat.churn = .27;
      for (let f=0;f<fps/5;f++) {
        boat.position.x += boat.velocity.x/fps;
        wake.update(boat,model,1/fps,light,800,true);
      }
      const indices = sheet.geometry.getIndex()!;
      const times = sheet.geometry.getAttribute('launch');
      const ribbons = sheet.geometry.getAttribute('sheet');
      const bands = new Set<number>();
      for (let j=0;j<sheet.geometry.drawRange.count;j+=3) {
        const a = indices.getX(j), b = indices.getX(j+1), c = indices.getX(j+2);
        const band = Math.floor(ribbons.getX(a));
        if (band<1) continue;
        bands.add(band);
        assert.equal(Math.floor(ribbons.getX(b)),band);
        assert.equal(Math.floor(ribbons.getX(c)),band);
        const launch = [times.getW(a),times.getW(b),times.getW(c)];
        assert.ok(Math.max(...launch)-Math.min(...launch)<.012,'Water sheets keep short segments across frame rates');
      }
      assert.equal(bands.size,10,'All stern streams remain connected at '+fps+' fps');
      return sprayFan.geometry.drawRange.count;
    });
    assert.ok(emitted[0]>0 && Math.max(...emitted)-Math.min(...emitted)<=1,'Spray emission follows elapsed time');
    wake.clear();
    boat.throttle = boat.churn = 0;
    boat.spray=1;
    for (let i=0;i<330;i++) {
      boat.position.x+=boat.velocity.x*dt;
      tick();
    }
    const {start,count} = sprayFan.geometry.drawRange;
    const order = sprayFan.geometry.getIndex()!;
    assert.ok(start+count>order.count/2 && count<sources.count*.4,'Only the live run of droplets is drawn across wraparound');
    for (let i=start+1;i<start+count;i++) {
      assert.ok(sources.getW(order.getX(i))>=sources.getW(order.getX(i-1)),'Launch times stay ordered through wraparound');
    }
    wake.clear();
  }
  console.log(spec.name, 'passed');
}
wake.dispose();
assert.equal(scene.children.length, 0);
