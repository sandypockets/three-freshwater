import { waterHeight, wavesGLSL } from './diveWaves';

const crossing = [
  [.051, -.58, .341, .8],
  [.036, -.717, .235, 3.6],
  [.024, -.275, -.956, 2.5],
  [.017, -1.18, -1.023, 5.3],
  [.012, -2.18, 1.711, 2.2],
  [.014, -2.73, -.821, 4.2],
  [.009, -3.19, 2.347, .34],
  [.006, -4.532, -1.18, 1.63],
].map(([height,x,z,phase]) => {
  const k = Math.hypot(x,z);
  return { height,x,z,phase,frequency:Math.sqrt(9.81*k),radius:height/k };
});

export function riverHeight(x:number, z:number, time:number, strength:number) {
  if (strength<=.4) return waterHeight(x,z,time,strength);
  let cross = 0, dx = 0, dz = 0;
  for (const wave of crossing) {
    const angle = x*wave.x+z*wave.z-time*wave.frequency+wave.phase;
    const orbit = wave.radius*Math.cos(angle);
    dx += wave.x*orbit;
    dz += wave.z*orbit;
    cross += wave.height*Math.sin(angle);
  }
  const fetch = (strength-.4)*2;
  const h = waterHeight(x-dx*fetch,z-dz*fetch,time,strength)+cross*fetch;
  return h+fetch*.94*(h*h-.005);
}

export const boatWaves = `
  ${wavesGLSL}
  float riverGust(vec2 p) {
    vec2 lane=windBasis*p-vec2(.94,.04)*diveTime;
    float bend=windNoise(lane*.047)*2.7;
    float windCover=windNoise(lane*vec2(.043,.148)+vec2(.31,bend));
    return clamp(gustAt(p)*(.53+.74*windCover)+.16*windCover,.16,1.);
  }

  vec3 windSea(vec2 parcel, float lod, float gust) {
    vec4 mainSea = rippleMip(windUV(parcel*.42),diveTime*.66+2.3,lod)-.5;
    vec2 oblique = (crossWind*parcel+vec2(-surfaceDrift,.025)*diveTime)/5.37;
    vec4 sideSea = rippleMip(oblique+vec2(.43,.17),diveTime*.77+4.8,lod+.5)-.5;
    vec3 incoming = vec3(.38*mainSea.a,transpose(windBasis)*mainSea.rg);
    vec3 reflected = vec3(.33*sideSea.a,transpose(crossWind)*sideSea.rg);
    vec2 a=vec2(-4.83,2.18), b=vec2(-5.41,1.07), c=vec2(-3.75,-3.21);
    vec3 phase=vec3(dot(parcel,a),dot(parcel,b),dot(parcel,c))-diveTime*vec3(7.21,7.36,6.96);
    vec3 energy=vec3(.012,.009,.008)*smoothstep(.18,.93,gust)*(1.-smoothstep(1.,2.94,lod));
    vec3 slope=energy*cos(phase);
    vec3 packets=vec3(dot(energy,sin(phase)),slope.x*a+slope.y*b+slope.z*c);
    return sqrt(waveStrength)*(mix(incoming,reflected,.55-.31*gust)*1.30+packets);
  }

  vec3 riverSwell(vec2 p, out vec2 parcel, out float squeeze) {
    parcel = p;
    squeeze = 0.;
    if (waveStrength<=.4) return longWave(p);
    vec3 crossSea = vec3(0.);
    vec2 orbit = vec2(0.);
    mat2 strain = mat2(0.);
    ${crossing.map(({height,x,z,phase,frequency,radius}) => `{
      vec2 k = vec2(${x},${z});
      float angle = dot(p,k)-diveTime*${frequency}+${phase};
      float s = sin(angle), c = cos(angle);
      crossSea += ${height}*vec3(s,k*c);
      orbit += ${radius}*k*c;
      strain += (${radius}*s)*outerProduct(k,k);
    }`).join('\n')}
    float fetch = (waveStrength-.4)*2.;
    parcel -= orbit*fetch;
    mat2 inverseStretch = mat2(1.)+strain*fetch;
    vec3 swell = longWave(parcel);
    swell.yz = inverseStretch*swell.yz;
    squeeze = determinant(inverseStretch)-1.+swell.x*1.66;
    parcel -= .35*swell.yz;
    swell += crossSea*fetch;
    swell.yz *= 1.+fetch*1.88*swell.x;
    swell.x += fetch*.94*(swell.x*swell.x-.005);
    return swell;
  }
  vec3 riverSwell(vec2 p) {
    vec2 parcel;
    float squeeze;
    return riverSwell(p,parcel,squeeze);
  }
`;
