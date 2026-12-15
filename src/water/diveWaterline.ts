import * as THREE from 'three';
import { createPlanarReflection, reflectionGLSL } from '../reflections/diveReflections';
import { waveUniforms, waterHeight } from '../waves/diveWaves';
import { diveLight } from '../underwater/diveMaterials';
import { surfaceDistances, surfaceWaves, wakeUniforms } from './diveSurface';
import { daylightColour, fresnel, uniformTime, wetRefraction } from '../underwater/diveOptics';
import { createDroplets } from '../underwater/diveDroplets';
import { createMaskFilm, portGLSL, screenVertex } from '../underwater/diveMaskFilm';
import { probeLookup, type SurfaceProbe } from '../reflections/diveProbe';
import type { DiveWater, DiveGear } from './diveWaters';

const interfaceFragment = `
  varying vec2 uvScreen;
  uniform sampler2D dryColorMap,dryDepthMap,wetView,belowView,bedChart,surfaceDepth,maskFilm,beadNormals;

  uniform mat4 belowProjection;
  uniform vec3 sunAir,waterColour;uniform vec2 chartCentre,pixelSize,filmTexel;
  uniform float diveDay;
  ${surfaceWaves}${reflectionGLSL}${probeLookup}${fresnel}${daylightColour}${wetRefraction}
  ${portGLSL}
  vec3 airView(vec2 uv){
    vec3 ray=rayAt(uv); vec3 airColor=exposed(texture2D(dryColorMap,uv).rgb);
    float d=texture2D(surfaceDepth,uv).r;
    if(d<=0.)return airColor;
    vec3 hit=eye+ray*d;
    float dist=distance(hit.xz,chartCentre);
    vec2 at=hit.xz-chartCentre;
    float nearBed=texture2D(bedChart,at/220.+.5).r, farBed=texture2D(bedChart,at/960.+.5).g;
    float bed=32.*mix(nearBed,farBed,smoothstep(81.,103.,dist));
    if(bed<.08)return airColor;
    float sceneDepth=texture2D(dryDepthMap,uv).x;
    vec3 geometry=mat3(basis)*viewAt(uv,sceneDepth);
    float objectY=eye.y+geometry.y;
    if(length(geometry)+.05<d&&abs(objectY-diveLevel)>.095)return airColor;
    float gust=gustAt(hit.xz);
    float footprint=d*pixelSize.y/max(.035,abs(ray.y));
    vec2 macro=longWave(hit.xz).yz*(1.-smoothstep(.18,1.9,footprint));
    vec2 slope=macro+wakeWave(hit.xz).yz+fineSlope(hit.xz,footprint,gust);
    vec3 n=normalize(vec3(-slope.x,1.,-slope.y));
    float variance=.022+sqrt(waveStrength)*(.023+.043*gust)*smoothstep(.008,.35,footprint);
    float incidence=dot(-ray,n);
    float cosTheta=clamp(.5*(incidence+sqrt(incidence*incidence+4.*variance*variance)),.001,1.);
    vec3 reflected=reflect(ray,n);
    float lod=clamp(1.15+log2(1.+28.*footprint)+gust*.65,1.15,4.6);
    float crestVisibility=smoothstep(-.04,.095,reflected.y);
    float roughPatch=clamp(gust*.61+.39*smoothstep(.12,.38,length(slope-macro)),0.,1.);
    float cone=.0025+.009*roughPatch+.024*smoothstep(.022,.35,footprint);
    vec4 mirror=reflectedScene(hit,reflected,cone);
    vec3 direct=mix(textureLod(airRadiance,reflected,max(.65,lod-.55)).rgb,mirror.rgb/max(.001,mirror.a),mirror.a);
    vec3 facing=normalize(vec3(reflected.x,0.,reflected.z)+vec3(.00001,0.,0.));
    vec3 rebound=normalize(facing+vec3(0.,abs(reflected.y)+.10+.16*gust,0.));
    vec3 broadSky=textureLod(airRadiance,rebound,2.6+.4*lod).rgb;
    vec3 shore=mix(exposed(broadSky)*(.63+.13*gust)+waterColour*.15,exposed(min(direct,vec3(24.))),crestVisibility);
    vec2 transmittedSlope=mix(macro,slope,.74);
    vec3 transmittedNormal=normalize(vec3(-transmittedSlope.x,1.,-transmittedSlope.y));
    vec3 refracted=refract(ray,transmittedNormal,1./1.333);
    float path=min(32.,bed/max(.2,-refracted.y));
    vec4 clip=belowProjection*vec4(hit+refracted*path,1.);
    vec2 floorUV=.5+.5*clip.xy/max(.01,clip.w);
    vec2 inside=smoothstep(vec2(0.),vec2(.06),floorUV)*smoothstep(vec2(0.),vec2(.06),1.-floorUV);
    vec3 under=mix(waterColour,texture2D(belowView,clamp(floorUV,.002,.998)).rgb,inside.x*inside.y);
    vec3 transmission=exp(-path*vec3(.11,.091,.166));
    under=mix(waterColour*.76,under,transmission);
    vec3 water=mix(under,shore,fresnelWater(cosTheta,.7502));
    vec3 halfSun=normalize(sunAir-ray);
    float nh=max(0.,dot(n,halfSun)), width=.024+variance*.7;
    float lobe=exp((nh*nh-1.)/max(.00001,width*width*nh*nh));
    water+=vec3(1.,.82,.60)*lobe*fresnelWater(cosTheta,.7502)*diveDay*1.55*smoothstep(-.014,.045,sunAir.y);
    return mix(airColor,water,smoothstep(.08,.36,bed)*(1.-smoothstep(225.,435.,dist)));
  }
  void main(){
    vec3 glass=portAt(uvScreen);
    float gap=portGap(glass);
    vec3 film=texture2D(maskFilm,uvScreen).rgb;
    vec3 filmX=texture2D(maskFilm,uvScreen+vec2(filmTexel.x,0.)).rgb-texture2D(maskFilm,uvScreen-vec2(filmTexel.x,0.)).rgb;
    vec3 filmY=texture2D(maskFilm,uvScreen+vec2(0.,filmTexel.y)).rgb-texture2D(maskFilm,uvScreen-vec2(0.,filmTexel.y)).rgb;
    float channel=windNoise(vec2(uvScreen.x*24.,uvScreen.y*5.)+windNoise(uvScreen*8.)*.9);
    gap-=.0015+film.r*(.002+.006*channel);
    float edge=max(.0014,fwidth(gap)*1.25);
    float dry=smoothstep(-edge,edge,gap);
    vec2 aspect=vec2(pixelSize.x/pixelSize.y,1.);
    vec2 across=normalize(vec2(dFdx(gap)/pixelSize.x,dFdy(gap)/pixelSize.y)+vec2(0.,.00001));
    float lip=exp(-abs(gap)/(.003+.0038*channel));
    vec2 bend=across*aspect*lip;
    vec2 runnel=vec2(filmX.r,filmY.r)*aspect;
    vec2 folding=vec2(filmX.b,filmY.b)*aspect;
    vec2 wetUV=clamp(uvScreen-bend*.022+folding*.018,pixelSize,1.-pixelSize);
    vec2 dryUV=clamp(uvScreen+bend*.025-runnel*.023,pixelSize,1.-pixelSize);
    float throughLip=(1.-dry)*lip*.23;
    vec3 c;
    if(dry+throughLip<.001)c=texture2D(wetView,wetUV).rgb;
    else{
      vec3 drop=texture2D(beadNormals,uvScreen).rgb;
      vec2 bulge=2.*drop.rg-drop.b;
      vec2 offset=aspect*bulge*(.024+.041*dot(bulge,bulge));
      vec3 air=airView(clamp(dryUV-offset,pixelSize,1.-pixelSize));
      if(drop.b>.02){
        vec2 skySide=vec2(dot(basis[0].xyz,sunAir),dot(basis[1].xyz,sunAir));
        float glint=pow(max(0.,dot(bulge,normalize(skySide+vec2(.0001)) )),5.);
        air=air*(1.-.14*dot(bulge,bulge))+vec3(.26,.235,.19)*glint*diveDay;
      }
      if(dry>.999)c=air;
      else c=mix(texture2D(wetView,wetUV).rgb,air,dry+throughLip);
    }
    float curl=smoothstep(-.014,-.004,gap)*(1.-smoothstep(.007,.023,gap));
    if(curl>.006){
      vec3 ray=rayAt(uvScreen);
      vec2 p=glass.xz;
      vec2 slope=longWave(p).yz+wakeWave(p).yz+fineSlope(p,.002,gustAt(p));
      vec3 waveNormal=normalize(vec3(-slope.x,1.,-slope.y));
      vec3 portNormal=normalize(-basis[2].xyz+mat3(basis)*vec3((2.*uvScreen-1.)*(lensReach-.18),0.));
      vec3 waterRay=refract(ray,-portNormal,.7502);
      float turn=1.-smoothstep(-.010,.020,gap+.003*(channel-.5));
      vec3 skin=normalize(mix(portNormal,waveNormal,turn));
      vec4 light=throughFacet(glass,waterRay,skin,.65);
      vec3 wetLight=waterLight(glass,reflect(waterRay,skin),1.25);
      c=mix(c,light.rgb+(1.-light.a)*wetLight,.86*curl);
    }
    c*=1.-.041*lip;
    gl_FragColor=vec4(c,1.);
    #include <colorspace_fragment>
  }`;

export function createWaterline(geometry: THREE.BufferGeometry, air: SurfaceProbe, riverbed: SurfaceProbe) {
  const airMirror = createPlanarReflection();
  const airSurface = surfaceDistances(geometry, { ...uniformTime, ...wakeUniforms });
  const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const wet = target(),
    dry = target(),
    below = target();
  dry.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  below.setSize(896, 896);
  const down = new THREE.PerspectiveCamera(129, 1, 0.055, 130);
  down.up.set(0, 0, -1);
  const size = 129,
    depths = new Uint8Array(size * size * 2),
    chart = new THREE.DataTexture(depths, size, size, THREE.RGFormat);
  chart.minFilter = chart.magFilter = THREE.LinearFilter;
  const u = {
    ...uniformTime,
    ...wakeUniforms,
    ...air.uniforms,
    ...riverbed.uniforms,
    wetView: { value: wet.texture },
    dryColorMap: { value: dry.texture },
    dryDepthMap: { value: dry.depthTexture },
    ...airMirror.uniforms,
    surfaceDepth: { value: airSurface.target.texture },
    belowView: { value: below.texture },
    bedChart: { value: chart },
    chartCentre: { value: new THREE.Vector2() },
    basis: { value: new THREE.Matrix4() },
    unproject: { value: new THREE.Matrix4() },
    belowProjection: { value: new THREE.Matrix4() },
    eye: { value: new THREE.Vector3() },
    sunAir: { value: new THREE.Vector3() },
    waterColour: diveLight.haze,
    lensReach: { value: 0.22 },
    maskFilm: { value: null as THREE.Texture | null },
    beadNormals: { value: null as THREE.Texture | null },
    filmTexel: { value: new THREE.Vector2() },
    pixelSize: { value: new THREE.Vector2() },
  };
  const pass = new THREE.Scene(),
    quadCamera = new THREE.Camera();
  const mat = new THREE.ShaderMaterial({
    uniforms: u,
    depthTest: false,
    depthWrite: false,
    vertexShader: screenVertex,
    fragmentShader: interfaceFragment,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  pass.add(quad);
  const film = createMaskFilm(u, quad.geometry, quadCamera);
  const droplets = createDroplets(quad.geometry, quadCamera);
  u.beadNormals.value = droplets.texture;
  u.filmTexel.value = film.texel;
  let fullySubmerged = false, shadowRefresh = -Infinity;
  let wetLast = true,
    refresh = -100,
    previous: DiveWater | undefined;
  let wakeIndex = 0,
    prepared = false;
  let lastPortGap = NaN, lastReach = 0, lastCentreWash = -Infinity;
  const rimClear = [false, false];
  const forward = new THREE.Vector3();
  const lastWake = new THREE.Vector2(Infinity, Infinity);
  const captureAt = new THREE.Vector3(Infinity, 0, 0),
    corner = new THREE.Vector3();
  function reset() {
    airMirror.invalidate();
    refresh = -100;
    shadowRefresh = -Infinity;
    film.reset();
    droplets.reset();
    wakeUniforms.wakes.value.forEach((w) => (w.z = -100));
    lastWake.set(Infinity, Infinity);
    wetLast = true;
    fullySubmerged = false;
    lastPortGap = NaN;
    lastCentreWash = -Infinity;
    rimClear.fill(false);
    wakeUniforms.washFront.value.z = -100;
  }
  function place(water: DiveWater, x: number, z: number) {
    const jumped = previous !== water || Math.hypot(x - u.chartCentre.value.x, z - u.chartCentre.value.y) > 40;
    if (jumped) {
      reset();
      lastWake.set(x, z);
    }
    previous = water;
    u.chartCentre.value.set(x, z);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const dx = (i + 0.5) / size - 0.5, dz = (j + 0.5) / size - 0.5, offset = (j * size + i) * 2;
        depths[offset] = Math.min(255, Math.round(water.depth(x + dx * 220, z + dz * 220) * 255 / 32));
        depths[offset + 1] = Math.min(255, Math.round(water.depth(x + dx * 960, z + dz * 960) * 255 / 32));
      }
    chart.needsUpdate = true;
  }
  function draw(
    renderer: THREE.WebGLRenderer,
    airScene: THREE.Scene,
    habitat: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    sheet: THREE.Mesh,
    water: DiveWater,
    gear: DiveGear,
    time: number,
    solar: THREE.Vector3,
  ) {
    const eye = camera.position,
      level = water.surface + waterHeight(eye.x, eye.z, time, waveUniforms.waveStrength.value);
    const gap = eye.y - level,
      isWet = gap < 0;
    if (isWet !== wetLast) {
      wakeUniforms.wakes.value[wakeIndex++ % 4].set(eye.x, eye.z, time, gear === 'sub' ? 0.02 : 0.011);
      lastWake.set(eye.x, eye.z);
      wetLast = isWet;
    }
    if (!prepared) {
      prepared = true;
      dry.samples = Math.min(4, renderer.capabilities.maxSamples);
      wet.setSize(renderer.domElement.width, renderer.domElement.height);
      dry.setSize(wet.width, wet.height);
      airSurface.target.setSize(wet.width, wet.height);
      [wet, dry, below, airSurface.target].forEach((buffer) => renderer.initRenderTarget(buffer));
      void renderer.compileAsync(pass, quadCamera);
      film.prepare(renderer);
      droplets.prepare(renderer);
      void renderer.compileAsync(airSurface.scene, camera);
    }
    if (gap > -0.12 && Math.hypot(eye.x - lastWake.x, eye.z - lastWake.y) > (gear === 'sub' ? 1.1 : 0.54)) {
      wakeUniforms.wakes.value[wakeIndex++ % 4].set(eye.x, eye.z, time, gear === 'sub' ? 0.011 : 0.006);
      lastWake.set(eye.x, eye.z);
    }
    const sub = gear === 'sub', reach = sub ? 0.42 : 0.23;
    camera.getWorldDirection(forward);
    const px = eye.x + forward.x * reach, pz = eye.z + forward.z * reach;
    const portGap = eye.y + forward.y * reach - water.surface - waterHeight(px, pz, time, waveUniforms.waveStrength.value);
    const wash = wakeUniforms.washFront.value;
    if (reach !== lastReach) {
      droplets.reset();
      rimClear.fill(false);
      lastPortGap = NaN;
      lastReach = reach;
    }
    const horizontal = Math.max(.001, Math.hypot(forward.x, forward.z));
    if (lastPortGap * portGap <= 0 && time - lastCentreWash > .55) {
      lastCentreWash = time;
      const strength = sub ? 0.056 : 0.038;
      wakeUniforms.washAxis.value.set(forward.x / horizontal, forward.z / horizontal, sub ? 0.58 : 0.24);
      wash.set(px, pz, time, portGap < lastPortGap ? strength : -strength * 0.65);
    }
    if (Math.abs(gap) < reach * 1.5) {
      for (let i = 0; i < 2; i++) {
        const lateral = i === 0 ? -.58 : .58, vertical = -.68;
        corner.set(lateral, vertical, 0).applyMatrix4(camera.projectionMatrixInverse);
        const curve = 1 - (reach - .20) * (lateral * lateral + vertical * vertical) * .26;
        corner.multiplyScalar(-reach * curve / corner.z).applyMatrix4(camera.matrixWorld);
        const rimGap = corner.y - water.surface - waterHeight(corner.x, corner.z, time, waveUniforms.waveStrength.value);
        if (rimGap > .012) rimClear[i] = true;
        if (rimGap < -.004 && rimClear[i]) {
          rimClear[i] = false;
          if (time - wash.z > .74) {
            wakeUniforms.washAxis.value.set(forward.x / horizontal, forward.z / horizontal, sub ? .29 : .135);
            wash.set(corner.x, corner.z, time, sub ? .014 : .009);
          }
        }
      }
    }
    lastPortGap = portGap;
    const washing = time - wash.z < 0.8 && gap > -0.85;
    if (!washing && gap < -reach * 1.65) {
      fullySubmerged = true;
      renderer.render(habitat, camera);
      return;
    }
    camera.updateMatrixWorld();
    let low = Infinity,
      high = -Infinity;
    for (const x of [-1, 1])
      for (const y of [-1, 1]) {
        corner.set(x, y, 0).applyMatrix4(camera.projectionMatrixInverse);
        corner.multiplyScalar(-reach / corner.z).applyMatrix4(camera.matrixWorld);
        const height = corner.y - water.surface - waterHeight(corner.x, corner.z, time, waveUniforms.waveStrength.value);
        low = Math.min(low, height);
        high = Math.max(high, height);
      }
    if (!washing && high < -0.15 && gap < -0.1) {
      fullySubmerged = true;
      renderer.render(habitat, camera);
      return;
    }
    const original = renderer.getRenderTarget(),
      sizeX = renderer.domElement.width,
      sizeY = renderer.domElement.height;
    wet.setSize(sizeX, sizeY);
    dry.setSize(sizeX, sizeY);
    airSurface.target.setSize(sizeX, sizeY);
    u.eye.value.copy(eye);
    u.unproject.value.copy(camera.projectionMatrixInverse);
    u.basis.value.copy(camera.matrixWorld);
    u.sunAir.value.copy(solar);
    u.pixelSize.value.set(1 / sizeX, 1 / sizeY);
    u.lensReach.value = reach;
    const shadow = renderer.shadowMap,
      auto = shadow.autoUpdate,
      dirty = shadow.needsUpdate;
    try {
      u.maskFilm.value = film.update(renderer, sizeX, sizeY, reach, fullySubmerged, time);
      droplets.update(renderer, u.maskFilm.value, camera.matrixWorld, sizeX, sizeY, time, fullySubmerged);
      fullySubmerged = false;
      if (low < 0.15) {
        renderer.setRenderTarget(wet);
        renderer.render(habitat, camera);
      }
      if (high >= -0.15) {
        shadow.autoUpdate = false;
        shadow.needsUpdate = false;
        if (time - refresh > 0.17 || Math.hypot(eye.x - captureAt.x, eye.z - captureAt.z) > 0.5) {
          down.position.set(eye.x, level - 0.13, eye.z);
          down.lookAt(eye.x, level - 2, eye.z);
          down.updateMatrixWorld();
          u.belowProjection.value.multiplyMatrices(down.projectionMatrix, down.matrixWorldInverse);
          sheet.visible = false;
          renderer.setRenderTarget(below);
          renderer.render(habitat, down);
          sheet.visible = true;
          refresh = time;
          captureAt.copy(eye);
        }
        if (time - shadowRefresh > .35) {
          shadow.autoUpdate = auto;
          shadow.needsUpdate = dirty;
          shadowRefresh = time;
        }
        renderer.setRenderTarget(dry);
        renderer.render(airScene, camera);
        shadow.autoUpdate = false;
        shadow.needsUpdate = false;
        airMirror.update(renderer, airScene, camera, water.surface, time);
        renderer.setRenderTarget(airSurface.target);
        renderer.render(airSurface.scene, camera);
      }
    } finally {
      sheet.visible = true;
      shadow.autoUpdate = auto;
      shadow.needsUpdate = dirty;
      renderer.setRenderTarget(original);
    }
    renderer.render(pass, quadCamera);
  }
  return { place, draw, reset };
}
