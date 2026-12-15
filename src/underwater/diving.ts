import * as THREE from 'three';
import { diveSites, loadDiveWater, type DiveGear, type DiveView, type DiveWater } from '../water/diveWaters';
import type { DryBridges } from '../environment/diveStructures';
import type { createDiveScene } from './diveScene';
import { drawViewport } from './diveInstruments';
import { species } from './diveSpecies';
import type { Sighting } from './diveFish';
import { createDiveSound } from '../audio/diveSound';
import { waterHeight, waveStrength } from '../waves/diveWaves';
import './diving.css';

export const diveRows = `
  <div class="freshwater-row freshwater-dive-row" hidden><span>Kit</span><div class="dive-kit"><select aria-label="Kit" class="dive-gear"><option value="scuba">Scuba diver</option><option value="sub">Personal mini-sub</option></select><button type="button" class="dive-sound" aria-pressed="true">Sound</button></div></div>
  <label class="freshwater-row freshwater-dive-row" hidden><span>Dive site</span><select class="dive-sites">${diveSites.map((site, i) => `<option value="${i}">${site.name}</option>`).join('')}</select></label>`;

interface Host {
  bridges: DryBridges;
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  focus: THREE.Vector3;
  keys: Set<string>;
  leave: () => void;
  notice: (text: string) => void;
}
interface Diver {
  water: DiveWater;
  gear: DiveGear;
  yaw: number;
  pitch: number;
  depth: number;
  speed: number;
  lamp: boolean;
  verticalSpeed: number;
  heave: number;
  target: number | null;
  resumeDepth: number;
  lastVertical: number;
}
export function createDiving(host: Host) {
  const { container, camera, canvas, keys } = host;
  const overlay = document.createElement('div');
  overlay.className = 'dive-view';
  overlay.hidden = true;
  overlay.innerHTML = `<canvas class="dive-glass" aria-hidden="true"></canvas>
    <div class="dive-observer" hidden><div class="dive-reticle"></div><i class="dive-target"></i><div class="dive-id"><strong></strong><span></span><small></small></div></div>
    <div class="dive-console"><div class="dive-readouts"><div><small class="dive-depth-label">Depth</small><b class="dive-depth">0.0</b> m</div><div><small>Above bed</small><b class="dive-clear">0.0</b> m</div></div>
    <div class="dive-actions"><button class="dive-observe" aria-pressed="false" title="Identify fish in view (O)">Observe</button><button class="dive-lamp" aria-pressed="false">Lamp</button><button class="dive-surface">Surface</button></div></div>
    <div class="dive-touch" aria-label="Dive movement"><button data-key="w">Forward</button><button data-key="s">Back</button><button data-key="e">Rise</button><button data-key="q">Descend</button></div>`;
  container.append(overlay);
  const glass = overlay.querySelector('canvas')!,
    depthText = overlay.querySelector('.dive-depth')!,
    clearText = overlay.querySelector('.dive-clear')!;
  const rows = container.querySelectorAll<HTMLElement>('.freshwater-dive-row'),
    gearPick = container.querySelector<HTMLSelectElement>('.dive-gear')!,
    sitePick = container.querySelector<HTMLSelectElement>('.dive-sites')!;
  const lamp = overlay.querySelector<HTMLButtonElement>('.dive-lamp')!,
    button = container.querySelector<HTMLButtonElement>('.freshwater-dive-button')!;
  const touch = new Set<string>(),
    way = new THREE.Vector3(),
    test = new THREE.Vector3();
  let frame: Awaited<ReturnType<typeof createDiveScene>> | undefined, load: Promise<NonNullable<typeof frame>> | undefined;
  let state: Diver | null = null,
    revision = 0,
    pending = false,
    clock = 0,
    activePointer: number | null = null;
  const sound = createDiveSound(),
    soundButton = container.querySelector<HTMLButtonElement>('.dive-sound')!;
  const observer = overlay.querySelector<HTMLElement>('.dive-observer')!,
    observeButton = overlay.querySelector<HTMLButtonElement>('.dive-observe')!;
  const name = observer.querySelector('strong')!,
    description = observer.querySelector('span')!,
    behaviour = observer.querySelector('small')!;
  const target = observer.querySelector<HTMLElement>('.dive-target')!,
    projected = new THREE.Vector3();
  let restingZoom = camera.zoom;
  let audioEnabled = true,
    observing = false,
    sighting: Sighting | null = null,
    lastLook = -1;
  function toggleObserve() {
    observing = !observing;
    observer.hidden = !observing;
    observer.classList.remove('has-fish');
    name.textContent = 'Aim at a fish';
    description.textContent = behaviour.textContent = '';
    observeButton.setAttribute('aria-pressed', String(observing));
    lastLook = -1;
    sighting = null;
  }
  observeButton.onclick = toggleObserve;
  soundButton.onclick = () => {
    audioEnabled = !audioEnabled;
    soundButton.setAttribute('aria-pressed', String(audioEnabled));
    if (audioEnabled) sound.activate();
    else sound.quiet();
  };
  const unlock = () => {
    if (audioEnabled && state) sound.activate();
  };
  container.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sound.quiet();
  });
  function toggleLamp() {
    if (state) {
      state.lamp = !state.lamp;
      lamp.setAttribute('aria-pressed', String(state.lamp));
    }
  }
  lamp.onclick = toggleLamp;
  const surfaceButton = overlay.querySelector<HTMLButtonElement>('.dive-surface')!;
  const depthLabel = overlay.querySelector<HTMLElement>('.dive-depth-label')!;
  const freeboard = (gear: DiveGear) => (gear === 'sub' ? 0.20 : 0.086);
  function phase(s: Diver) {
    if (s.target !== null) return s.target < 0 ? 'surfacing' : 'submerging';
    return s.depth <= -freeboard(s.gear) + 0.012 ? 'surfaced' : 'diving';
  }
  function changeDepth(up: boolean) {
    if (!state) return;
    if (up && state.depth > 0.65) state.resumeDepth = state.depth;
    const bed = state.water.depth(camera.position.x, camera.position.z);
    state.target = up
      ? -freeboard(state.gear)
      : Math.min(Math.max(0.2, state.resumeDepth), bed - (state.gear === 'sub' ? 0.48 : 0.25));
  }
  surfaceButton.onclick = () => {
    if (state) changeDepth(!['surfaced', 'surfacing'].includes(phase(state)));
  };

  for (const b of overlay.querySelectorAll<HTMLButtonElement>('[data-key]')) {
    b.onpointerdown = (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      touch.add(b.dataset.key!);
    };
    b.onlostpointercapture = () => touch.delete(b.dataset.key!);
    b.onpointerup = b.onpointercancel = () => touch.delete(b.dataset.key!);
  }
  window.addEventListener('blur', () => {
    touch.clear();
    activePointer = null;
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (state && activePointer === null) {
      activePointer = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state || e.pointerId !== activePointer) return;
    state.yaw += e.movementX * 0.004;
    state.pitch = THREE.MathUtils.clamp(state.pitch - e.movementY * 0.0035, -1.3, 1.32);
  });
  canvas.addEventListener('lostpointercapture', () => {
    activePointer = null;
  });
  window.addEventListener('keydown', (e) => {
    if (
      !state ||
      e.repeat ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLInputElement
    )
      return;
    if (e.key.toLowerCase() === 'l') toggleLamp();
    if (e.key.toLowerCase() === 'o') toggleObserve();
  });
  function kit() {
    if (!state) return;
    const wasAfloat = phase(state) === 'surfaced' || phase(state) === 'surfacing';
    state.gear = gearPick.value === 'sub' ? 'sub' : 'scuba';
    state.lamp = state.gear === 'sub';
    lamp.setAttribute('aria-pressed', String(state.lamp));
    if (wasAfloat && state.depth !== -freeboard(state.gear)) state.target = -freeboard(state.gear);
    overlay.dataset.gear = state.gear;
    drawViewport(glass, state.gear);
    gearPick.blur();
  }
  gearPick.onchange = kit;
  new ResizeObserver(() => {
    if (state) drawViewport(glass, state.gear);
  }).observe(canvas);
  function stop() {
    revision++;
    pending = false;
    button.removeAttribute('aria-busy');
    button.textContent = 'Dive';
    const prior = state;
    if (prior && camera.zoom !== restingZoom) {
      camera.zoom = restingZoom;
      camera.updateProjectionMatrix();
    }
    state = null;
    frame?.hideAir();
    sound.quiet();
    if (observing) toggleObserve();
    overlay.hidden = true;
    rows.forEach((row) => (row.hidden = true));
    touch.clear();
    activePointer = null;
    return prior;
  }
  function orient(s: Diver) {
    const p = camera.position;
    camera.up.set(0, 1, 0);
    host.focus.set(
      p.x + Math.cos(s.yaw) * Math.cos(s.pitch) * 10,
      p.y + Math.sin(s.pitch) * 10,
      p.z + Math.sin(s.yaw) * Math.cos(s.pitch) * 10,
    );
    camera.lookAt(host.focus);
  }
  async function start(
    index?: number,
    gear?: DiveGear,
    here?: { x: number; z: number; yaw?: number; pitch?: number; depth?: number; lamp?: boolean },
    view?: DiveView,
    enter?: () => void,
  ) {
    const token = ++revision;
    if (audioEnabled && navigator.userActivation.isActive) sound.activate();
    pending = true;
    button.textContent = 'Loading…';
    button.setAttribute('aria-busy', 'true');
    try {
      const site = diveSites[index ?? 0];
      if (!site) throw Error('Unknown site');
      load ??= import('./diveScene')
        .then((m) => m.createDiveScene(host.bridges))
        .catch((e) => {
          load = undefined;
          throw e;
        });
      const [world, waters] = await Promise.all([
        load,
        here
          ? Promise.all((['river', 'canal', 'deschenes'] as const).map(loadDiveWater))
          : Promise.all([loadDiveWater(site.water)]),
      ]);
      if (token !== revision) return false;
      const local = here && waters.find((w) => w.depth(here.x, here.z) > 1.35);
      const water = local ?? waters.find((w) => w.id === site.water)!;
      const pier = view === 'pier' ? site.pierView : undefined;
      const float = view === 'float' || !!pier;
      const waterlineAt = pier?.at ?? (float ? site.floatAt ?? site.waterlineAt : view === 'waterline' ? site.waterlineAt : undefined);
      let x = local && here ? here.x : (waterlineAt?.[0] ?? site.x),
        z = local && here ? here.z : (waterlineAt?.[1] ?? site.z),
        d = water.depth(x, z);
      if (d < 1) throw Error('Dive entry is outside mapped water');
      frame = world;
      frame.resetWaterline();
      frame.place(water, x, z);
      const craft = gear ?? (gearPick.value === 'sub' ? 'sub' : 'scuba');
      const initialDepth = (d: number) => view ? (craft === 'sub' ? 0.46 : 0.32) : Math.max(0.42, Math.min(d - 0.54, d > 5 ? d - 1.9 : d * 0.54));
      const nearby = local
        ? diveSites
            .filter((s) => s.water === water.id)
            .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0]
        : site;
      if (frame.inside(test.set(x, water.surface - initialDepth(d), z))) {
        x = nearby.x;
        z = nearby.z;
        d = water.depth(x, z);
        frame.place(water, x, z);
      }
      const destination =
        local && here?.depth !== undefined ? THREE.MathUtils.clamp(here.depth, 0.45, d - 0.54) : initialDepth(d);
      const depth = here || float ? -freeboard(craft) : destination;
      enter?.();
      if (!state) restingZoom = camera.zoom;
      state = {
        water,
        gear: craft,
        yaw: (local && here?.yaw) ?? pier?.heading ?? nearby.heading,
        pitch: (local && here?.pitch) ?? pier?.pitch ?? (float ? 0.075 : view === 'waterline' ? 0.78 : -0.11),
        depth,
        speed: 0,
        lamp: craft === 'sub',
        target: here ? destination : null,
        verticalSpeed: 0,
        heave: 0,
        resumeDepth: destination,
        lastVertical: 0,
      };
      camera.position.set(x, water.surface - depth, z);
      orient(state);
      sitePick.value = String(diveSites.indexOf(nearby));
      sighting = null;
      lastLook = -1;
      gearPick.value = craft;
      rows.forEach((row) => (row.hidden = false));
      overlay.hidden = false;
      kit();
      if (local && here?.lamp !== undefined) {
        state.lamp = here.lamp;
        lamp.setAttribute('aria-pressed', String(state.lamp));
      }
      pending = false;
      button.textContent = 'Dive';
      button.removeAttribute('aria-busy');
      return true;
    } catch {
      if (token === revision) {
        host.leave();
        host.notice('Could not load the dive site. Select Dive to try again.');
      }
      return false;
    }
  }
  sitePick.onchange = () => {
    void start(Number(sitePick.value));
    sitePick.blur();
  };
  const held = (k: string) => keys.has(k) || touch.has(k);
  return {
    start,
    stop,
    changeDepth,
    get chart() {
      return state?.water;
    },
    get active() {
      return !!state;
    },
    get pending() { return pending; },
    get selected() {
      return pending || !!state;
    },
    get state() {
      return state
        ? {
            gear: state.gear,
            water: state.water.id,
            depth: Math.max(0, state.depth),
            phase: phase(state),
            yaw: state.yaw,
            pitch: state.pitch,
            clearance: state.water.depth(camera.position.x, camera.position.z) - state.depth,
            x: camera.position.x,
            z: camera.position.z,
            lamp: state.lamp,
            observing,
            sighting,
            sound: audioEnabled,
          }
        : null;
    },
    go(x: number, z: number) {
      if (!state || state.water.depth(x, z) < 1.35) return false;
      const depth = Math.min(state.depth, state.water.depth(x, z) - 0.55);
      frame!.place(state.water, x, z);
      if (frame!.inside(test.set(x, state.water.surface - depth, z))) {
        frame!.place(state.water, camera.position.x, camera.position.z);
        return false;
      }
      camera.position.x = x;
      camera.position.z = z;
      state.depth = depth;
      camera.position.y = state.water.surface - state.depth;
      orient(state);
      return true;
    },
    update(dt: number) {
      const s = state;
      if (!s || !frame) return;
      const p = camera.position,
        sub = s.gear === 'sub',
        radius = sub ? 0.48 : 0.25,
        roof = sub ? 0.48 : 0.16;
      clock += dt;
      s.yaw += (Number(held('arrowright')) - Number(held('arrowleft'))) * dt * 1.24;
      s.pitch = THREE.MathUtils.clamp(s.pitch + (Number(held('arrowup')) - Number(held('arrowdown'))) * dt, -1.3, 1.32);
      const f = Number(held('w')) - Number(held('s')),
        side = Number(held('d')) - Number(held('a')),
        vertical = Number(held('e')) - Number(held('q'));
      s.speed = THREE.MathUtils.damp(s.speed, f * (sub ? 3.6 : 1.05) * (held('shift') ? 1.65 : 1), sub ? 2.1 : 4, dt);
      const stride = side * (sub ? 1.3 : 0.8);
      way.set(Math.cos(s.yaw) * s.speed - Math.sin(s.yaw) * stride, 0, Math.sin(s.yaw) * s.speed + Math.cos(s.yaw) * stride);
      const step = way.length() * dt;
      if (step > 0.0001) {
        way.normalize();
        test.copy(p).addScaledVector(way, step + radius);
        const depth = s.water.depth(test.x, test.z);
        if (depth >= radius + roof + 0.1 && s.depth < depth - radius + 0.18 && !frame.blocked(p, way, step + radius)) {
          p.addScaledVector(way, step);
        } else s.speed = 0;
      }
      const bottom = s.water.depth(p.x, p.z),
        maxDepth = Math.max(0, bottom - radius),
        floatDepth = -freeboard(s.gear);
      if (vertical) {
        if (vertical > 0 && s.lastVertical <= 0 && s.depth > 0.65) s.resumeDepth = s.depth;
        s.target = null;
      }
      if (!vertical && s.lastVertical > 0 && s.depth < -0.035) s.target = floatDepth;
      s.lastVertical = vertical;
      if (s.target !== null) s.target = THREE.MathUtils.clamp(s.target, floatDepth, maxDepth);
      const nearSurface = 1 - THREE.MathUtils.smoothstep(Math.abs(s.depth), 0.08, 1.05);
      const maxRate = (sub ? 1.55 : 1.03) * (1 - nearSurface * 0.67);
      const pitchLift = Math.sin(s.pitch) * s.speed * 0.7;
      const demand =
        s.target === null
          ? vertical * maxRate + (vertical || s.depth > 0 ? pitchLift : 0)
          : THREE.MathUtils.clamp((s.depth - s.target) * 2.5, -maxRate, maxRate);
      s.verticalSpeed = THREE.MathUtils.damp(s.verticalSpeed, demand, sub ? 3.8 : 5.8, dt);
      const stepY = s.verticalSpeed * dt;
      way.set(0, Math.sign(stepY), 0);
      if (Math.abs(stepY) > 0.00001 && frame.blocked(p, way, Math.abs(stepY) + radius)) {
        s.verticalSpeed = 0;
        s.target = null;
      } else s.depth = THREE.MathUtils.clamp(s.depth - stepY, floatDepth, maxDepth);
      if (s.target !== null && Math.abs(s.target - s.depth) < 0.012 && Math.abs(s.verticalSpeed) < 0.1) {
        s.depth = s.target;
        s.target = null;
        s.verticalSpeed = 0;
      }
      if ((s.depth <= floatDepth + 0.001 && s.verticalSpeed > 0) || (s.depth >= maxDepth - 0.001 && s.verticalSpeed < 0))
        s.verticalSpeed = 0;
      const afloat = 1 - THREE.MathUtils.smoothstep(s.depth, -0.05, sub ? 0.85 : 0.55);
      const fetch = waveStrength(s.water, p.x, p.z);
      const swell = waterHeight(p.x, p.z, clock, fetch);
      if (afloat > 0) {
        const c = Math.cos(s.yaw), z = Math.sin(s.yaw), beam = sub ? .68 : .22;
        const cx = p.x - c * (sub ? .75 : .22), cz = p.z - z * (sub ? .75 : .22);
        const support = (waterHeight(cx - z * beam, cz + c * beam, clock, fetch)
          + waterHeight(cx + z * beam, cz - c * beam, clock, fetch)) * .5;
        s.heave = THREE.MathUtils.damp(s.heave, support, sub ? 1.15 : 2.25, dt);
      }
      p.y = s.water.surface - s.depth + s.heave * afloat;
      const status = phase(s),
        dry = status === 'surfaced',
        ascending = status === 'surfacing';
      const action = dry || ascending ? 'Submerge' : 'Surface';
      if (surfaceButton.textContent !== action) surfaceButton.textContent = action;
      const label = dry ? 'At surface' : ascending ? 'Surfacing' : status === 'submerging' ? 'Descending' : 'Depth';
      if (depthLabel.textContent !== label) depthLabel.textContent = label;
      const zoom = THREE.MathUtils.damp(camera.zoom, restingZoom * (observing ? 1.42 : 1), 6, dt);
      if (Math.abs(zoom - camera.zoom) > 0.0001) {
        camera.zoom = zoom;
        camera.updateProjectionMatrix();
      }
      orient(s);
      frame.place(s.water, p.x, p.z);
      sound.update(
        s.gear,
        clock,
        s.speed,
        audioEnabled && !document.hidden,
        THREE.MathUtils.smoothstep(p.y - s.water.surface - swell, -0.16, 0.12),
      );
      if (observing && clock - lastLook > 0.12) {
        lastLook = clock;
        sighting = frame.sight(p, camera.getWorldDirection(way), s.water);
        const field = sighting ? species[sighting.kind] : null;
        name.textContent = field?.name ?? 'Aim at a fish';
        description.textContent = field?.mark ?? '';
        behaviour.textContent = sighting ? sighting.behaviour + ' · ' + sighting.metres.toFixed(1) + ' m' : '';
        observer.classList.toggle('has-fish', !!sighting);
      }
      if (observing && sighting) {
        projected.copy(sighting.position).project(camera);
        target.style.left = (projected.x + 1) * 50 + '%';
        target.style.top = (1 - projected.y) * 50 + '%';
      }
      depthText.textContent = Math.max(0, s.depth).toFixed(1);
      clearText.textContent = Math.max(0, bottom - s.depth).toFixed(1);
    },
    draw(renderer: THREE.WebGLRenderer, airScene: THREE.Scene, day: number, solar: THREE.Vector3) {
      if (state && frame) frame.draw(renderer, airScene, camera, state.water, state.gear, state.lamp, day, clock, solar);
    },
  };
}
