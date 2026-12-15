import * as THREE from 'three';
import { screenVertex } from './diveMaskFilm';

const columns = 12, rows = 8;
const sites = `
  const ivec2 grid=ivec2(${columns},${rows});
  float seed(vec2 p){vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
  vec2 home(ivec2 id){vec2 p=vec2(id);return (p+.06+.88*vec2(seed(p+17.2),seed(p+8.6)))/vec2(grid);}
`;
export function createDroplets(quad: THREE.BufferGeometry, camera: THREE.Camera) {
  const buffer = () => new THREE.WebGLRenderTarget(columns, rows, {
    type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
  });
  let read = buffer(), write = buffer(), last = -Infinity;
  const normals = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const uniforms = {
    history: { value: read.texture }, film: { value: null as THREE.Texture | null },
    elapsed: { value: 0 }, reset: { value: false }, flooded: { value: false },
    gravity: { value: new THREE.Vector2() }, aspect: { value: 1 },
  };
  const simulation = new THREE.Scene(), beads = new THREE.Scene();
  const step = new THREE.ShaderMaterial({
    uniforms, depthWrite: false, depthTest: false, vertexShader: screenVertex,
    fragmentShader: `uniform sampler2D history,film;uniform float elapsed,aspect;
      uniform vec2 gravity;uniform bool reset,flooded;
      ${sites}
      void main(){
        ivec2 id=ivec2(gl_FragCoord.xy);vec2 anchor=home(id);
        vec4 old=texelFetch(history,id,0);
        float contactAtHome=texture2D(film,anchor).g;
        float retention=seed(vec2(id)+38.9);
        if(reset)old=vec4(anchor,(flooded||contactAtHome>.64)?-1.:0.,0.);
        vec2 centre=old.xy;float mass=old.z,age=old.w;
        if(mass>0.){
          float sticking=mix(1.1,.13,mass)+.25*retention;
          age+=elapsed;
          float slip=smoothstep(sticking,sticking+.42,age);
          float speed=slip*mass*mass*(.26+.15*retention);
          vec2 drift=gravity+vec2(.065*sin(centre.y*23.+retention*27.)*abs(gravity.y)/aspect,0.);
          centre-=drift*speed*elapsed;
          mass-=elapsed*(.085+.065*slip);
          if(centre.y<-.03||texture2D(film,centre).g>.7||mass<.08)mass=0.;
        }else if(contactAtHome>.64){centre=anchor;mass=-1.;age=0.;}
        else if(mass<0.&&contactAtHome<.22){
          mass=retention<.70?.23+.77*pow(seed(vec2(id)+76.7),1.6):0.;
          centre=anchor;age=0.;
        }
        gl_FragColor=vec4(centre,mass,age);
      }`,
  });
  const simMesh = new THREE.Mesh(quad, step);
  simMesh.frustumCulled = false;
  simulation.add(simMesh);
  const sprites = new THREE.InstancedBufferGeometry();
  sprites.setAttribute('position', quad.getAttribute('position'));
  sprites.setIndex(quad.index);
  sprites.instanceCount = rows * columns;
  const shape = new THREE.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false,
    vertexShader: `uniform sampler2D history;uniform float aspect;uniform vec2 gravity;
      varying vec2 beadAt;varying float slip,grain;
      ${sites}
      void main(){
        ivec2 id=ivec2(gl_InstanceID%grid.x,gl_InstanceID/grid.x);
        vec4 drop=texelFetch(history,id,0);
        if(drop.z<=0.){gl_Position=vec4(2.,2.,0.,1.);return;}
        grain=seed(vec2(id)+38.9);
        slip=smoothstep(.30,1.15,drop.w)*drop.z*clamp(length(gravity),0.,1.);
        float radius=.0025+.011*drop.z;
        vec2 q=position.xy;
        q.y=(q.y+1.)*(1.15+2.1*slip)-1.15;
        q.x*=1.16;
        beadAt=q;
        vec2 up=vec2(gravity.x*aspect,gravity.y);
        up=normalize(up+vec2(0.,.0001));
        vec2 d=vec2(up.y,-up.x)*q.x+up*q.y;
        gl_Position=vec4(2.*(drop.xy+d*radius*vec2(1./aspect,1.))-1.,0.,1.);
      }`,
    fragmentShader: `varying vec2 beadAt;varying float slip,grain;uniform vec2 gravity;uniform float aspect;
      void main(){
        vec2 p=beadAt;p.x+=.10*sin(p.y*1.85+grain*13.);
        float stretch=1.+slip*.38;
        vec2 bulb=vec2(p.x*(1.+.11*p.y),p.y/stretch);
        float head=length(bulb);
        float tail=1.+4.0*slip;
        float narrow=mix(.34,.065,clamp(p.y/tail,0.,1.));
        float thread=length(vec2(p.x/narrow,(p.y-clamp(p.y,.25,max(.25,tail-.2)))/.25));
        float d=min(head,thread);
        float alpha=1.-smoothstep(1.-max(.10,fwidth(d)),1.,d);
        if(alpha<.01)discard;
        vec2 slope=head<=thread?bulb:vec2(clamp(p.x/narrow,-1.,1.)*.39,0.);
        vec2 up=normalize(vec2(gravity.x*aspect,gravity.y+.0001));
        slope=vec2(up.y,-up.x)*slope.x+up*slope.y;
        gl_FragColor=vec4((.5+.5*slope)*alpha,alpha,alpha);
      }`,
  });
  const batch = new THREE.Mesh(sprites, shape);
  batch.frustumCulled = false;
  beads.background = new THREE.Color(0);
  beads.add(batch);
  return {
    texture: normals.texture,
    reset() { last = -Infinity; },
    prepare(renderer: THREE.WebGLRenderer) {
      void renderer.compileAsync(simulation, camera);
      void renderer.compileAsync(beads, camera);
    },
    update(renderer: THREE.WebGLRenderer, film: THREE.Texture, basis: THREE.Matrix4, width: number, height: number, time: number, wet: boolean) {
      const w = Math.ceil(width * .72), h = Math.ceil(height * .72);
      uniforms.reset.value = time - last > .24 || w !== normals.width || h !== normals.height;
      uniforms.flooded.value = wet;
      uniforms.elapsed.value = Math.min(.08, Math.max(0, time - last));
      uniforms.aspect.value = width / height;
      uniforms.gravity.value.set(basis.elements[1] / uniforms.aspect.value, basis.elements[5]);
      uniforms.film.value = film;
      uniforms.history.value = read.texture;
      renderer.setRenderTarget(write);
      renderer.render(simulation, camera);
      [read, write] = [write, read];
      uniforms.history.value = read.texture;
      normals.setSize(w, h);
      renderer.setRenderTarget(normals);
      renderer.render(beads, camera);
      last = time;
    },
  };
}
