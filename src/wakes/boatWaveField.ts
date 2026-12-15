import * as THREE from 'three';
import { createPontoonField, type PontoonContact } from './pontoonWake';
import { pontoonWash } from './pontoonWash';
import { runaboutWash } from './runaboutWash';

const trailField = /* glsl */`
  varying vec4 crossSection;
  varying vec3 current;
  uniform float canoe, pontoon;
  ${runaboutWash}
  ${pontoonWash}
  uniform sampler2D bubbles;
  void main() {
    if (canoe+pontoon < .5) {
      gl_FragColor = planingWake(crossSection,current,bubbles);
      return;
    }
    float y = crossSection.x, width = crossSection.y, t = max(0.,crossSection.z), x = crossSection.w;
    float drive = smoothstep(.13, mix(8., 1.9, canoe), current.x);
    vec2 p = vec2(x,y);
    float bend = texture2D(bubbles,p*.042+vec2(t*.007,0.)).g-.5;
    float turbulence = texture2D(bubbles,p*vec2(.15,.29)+bend*.48+vec2(-t*.048,t*.017)).g;
    float wash = pontoon*drive*exp(-t*1.47);
    float d = abs(y)-width*.79;
    float wavelength = .86 + .41*sqrt(t) + .55*drive;
    float heel = 1.+.48*propeller.w*sign(y);
    float envelope = exp(-abs(d+.27*wavelength)/(wavelength*(d>0.?.37:1.5)));
    float phase = 5.2*d/wavelength + .34*sin(x*.73-t*.59) + bend*.54;
    float crest = cos(phase);
    float packet = .63+.37*cos(x*(.85+.27*canoe)+y*.62-t*.6);
    float entry = smoothstep(0.,mix(.85,.21,canoe),t*current.x);
    float side = heel * drive * mix(.31,.076,canoe) * envelope * packet * entry;
    float transverse = cos((t*current.x-abs(y)*.37)*2.4/(1.+.11*current.x));
    float crossWave = .075 * drive * transverse * exp(-t/3.8) * exp(-abs(y)/max(1.,width*.55));
    float height = side*(crest+.24*(2.*crest*crest-1.)) + crossWave;
    height *= 1.-wash*.65;
    float fringe = heel*entry*smoothstep(.23,.91,crest)*envelope*packet*drive*
      (.30+.86*smoothstep(.24,.74,turbulence+.13*bend))*mix(1.0,.07,canoe)*exp(-t/5.2);
    float clearStern = pontoon*drive*smoothstep(.12,.34,propeller.z)*(1.-smoothstep(1.44,2.54,abs(y)))*(1.-smoothstep(1.68,4.1,t*current.x));
    vec4 wake = vec4(height,fringe,fringe*.57,0.)*(1.-clearStern);
    if (pontoon > .5) wake += pontoonWash(crossSection,current,bubbles);
    float fade = current.z*(1.-smoothstep(.85,1.,abs(y)/width));
    gl_FragColor = wake*fade;
  }`;

const contactField = /* glsl */`
  varying vec2 vBand, water;
  varying float pressureLoad;
  float bell(float x) { return exp(-x*x); }
  uniform float time,strength,motor,planing;
  uniform sampler2D bubbles;
  void main() {
    float u = vBand.y, fore = vBand.x;
    float n = texture2D(bubbles,water*.46+vec2(-time*.12,time*.035)).g;
    float lip = u-(.18+.15*(n-.5));
    float ridge = exp(-lip*lip*15.);
    float trough = exp(-pow(abs(u-.72)*4.,2.));
    float bow = smoothstep(.03,.78,fore);
    float entry = strength*(.28+.72*bow);
    float taper = 1.-smoothstep(.68,1.,u);
    float h = mix(.065,.25,motor)*entry*(ridge-trough*.36)*taper;
    float breaking = motor*entry*ridge*smoothstep(.18,.78,n)*(.33+.55*bow);
    if (planing > 0.) {
      float strike = smoothstep(.08,.32,fore)*(1.-smoothstep(.84,1.,fore));
      float pressure = strength*strike*pressureLoad;
      float ramp = smoothstep(.22,.85,fore);
      float streak = texture2D(bubbles,water*.19+vec2(time*.023,0.)).g;
      float offset = .13+.21*(1.-ramp)+.08*(streak-.5);
      float distance = u-offset;
      float crown = bell(distance/mix(.29,.17,smoothstep(-.1,.12,distance)));
      float shoulder = bell((distance+.14)/.38);
      float runoff = .42*shoulder+.74*crown-.27*trough;
      float surge = pressure*runoff*(.157+.063*streak+.039*n);
      h = mix(h,surge*taper,planing);
      float rupture = smoothstep(.54,1.34,pressure+.49*(n-.5)+.4*(streak-.5));
      breaking = mix(breaking,pressure*rupture*(.85*crown+.52*shoulder),planing);
    }
    gl_FragColor = vec4(h,breaking,breaking*.74,0.);
  }`;

const rippleField = /* glsl */`
  varying vec2 disk; varying vec3 event;
  void main() {
    float t = event.x, r = length(vec2(disk.x*1.1+.05*sin(disk.y*4.+t),disk.y));
    float fade = event.y*exp(-t*.91)*smoothstep(0.,.065,t)*(1.-smoothstep(.71,1.,r));
    float crest = cos(r*22.-t*2.)*smoothstep(.1,.45,r);
    float core = exp(-7.*r*r)*exp(-t);
    gl_FragColor = vec4(.043*crest,core*(.06+.62*event.z),core*(.35+.55*event.z),0.)*fade;
  }`;

export function createBoatWaveField(trail: THREE.Mesh, contact: THREE.Mesh, eddies: THREE.InstancedMesh, impacts: THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>, pontoon: PontoonContact) {
  const makeTarget = (size: number) => new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false,
  });
  const target = makeTarget(1024), detail = makeTarget(384);
  const scene = new THREE.Scene();
  const tubes = createPontoonField(pontoon,(contact.material as THREE.ShaderMaterial).uniforms);
  scene.add(impacts,tubes);
  const sources = [trail,contact,eddies];
  const copies = sources.map((source,i) => {
    const sourceMaterial = source.material as THREE.ShaderMaterial;
    const material = new THREE.ShaderMaterial({
      uniforms: sourceMaterial.uniforms, vertexShader: sourceMaterial.vertexShader,
      fragmentShader: [trailField,contactField,rippleField][i],
      side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false, depthTest: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    const copy = source instanceof THREE.InstancedMesh ? new THREE.InstancedMesh(source.geometry, material, source.instanceMatrix.count) : new THREE.Mesh(source.geometry, material);
    if (copy instanceof THREE.InstancedMesh) copy.instanceMatrix = eddies.instanceMatrix;
    copy.frustumCulled = false; copy.matrixAutoUpdate = false; scene.add(copy);
    return copy;
  });
  const contactCopy = copies[1];
  return {
    target, detail, scene,
    render(renderer: THREE.WebGLRenderer, camera: THREE.OrthographicCamera, destination: THREE.WebGLRenderTarget) {
      copies.forEach((copy,i) => {
        copy.matrix.copy(sources[i].matrixWorld);
        copy.matrixWorldNeedsUpdate = true;
        if (copy instanceof THREE.InstancedMesh) copy.count = eddies.count;
      });
      contactCopy.visible = !pontoon.active;
      tubes.visible = pontoon.active && pontoon.loads.lengthSq()>0 && (Math.abs(pontoon.speed.value)>.18 || pontoon.thrust.value!==0);
      if (tubes.visible) {
        tubes.matrix.copy(contact.matrixWorld);
        tubes.matrixWorldNeedsUpdate = true;
      }
      impacts.visible = destination === detail && impacts.geometry.drawRange.count>0;
      impacts.material.uniforms.pixelsPerMetre.value = destination.width/(camera.right-camera.left);
      renderer.setRenderTarget(destination);
      renderer.render(scene,camera);
    },
    dispose() {
      target.dispose(); detail.dispose();
      tubes.geometry.dispose(); tubes.material.dispose();
      for (const copy of copies) {
        copy.material.dispose();
        if (copy instanceof THREE.InstancedMesh) copy.dispose();
      }
    },
  };
}
