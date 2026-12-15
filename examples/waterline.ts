import { trackRiverDownloads } from './loading';

const statusText = document.querySelector<HTMLElement>('#status')!;
const progress = document.querySelector<HTMLElement>('#progress')!;
const tide = document.querySelector<HTMLElement>('#tide')!;
const percent = document.querySelector<HTMLElement>('#percent')!;
const canvas = document.querySelector('canvas')!;
const poster = document.querySelector<HTMLImageElement>('#poster')!;
const views = document.querySelector<HTMLElement>('.views')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('button[data-view]')];
const actions = document.querySelector<HTMLElement>('.actions')!;
const depth = document.querySelector<HTMLElement>('.depth')!;
const level = document.querySelector<HTMLInputElement>('#level')!;
const motion = document.querySelector<HTMLButtonElement>('#motion')!;
let failed = false;
let selectView: ((snap: boolean) => void) | undefined;

function revealPreviews(textOnly: boolean) {
  views.classList.toggle('text-only', textOnly);
  views.inert = false;
}

function afterPaint() {
  return new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

function showProgress(value: number, stage: string) {
  if (failed || progress.ariaValueNow === String(value)) return;
  if (statusText.textContent !== stage) statusText.textContent = stage;
  progress.ariaValueNow = String(value);
  tide.style.setProperty('--loaded', String(value / 100));
  percent.textContent = String(value);
}

function finishLoading(message: string) {
  if (views.inert) revealPreviews(true);
  progress.hidden = true;
  percent.hidden = true;
  statusText.textContent = message;
}

function highlight() {
  buttons.forEach((button, index) => {
    button.setAttribute('aria-pressed', String(level.valueAsNumber === 300 - index * 100));
  });
}

buttons.forEach((button, index) => {
  button.onclick = () => {
    const image = button.querySelector('img')!;
    poster.src = image.src;
    poster.alt = button.textContent!.trim() + ' at Alexandra Bridge';
    level.valueAsNumber = 300 - index * 100;
    highlight();
    selectView?.(true);
  };
});

function showStills() {
  failed = true;
  selectView = undefined;
  canvas.hidden = actions.hidden = depth.hidden = true;
  poster.hidden = false;
  finishLoading('3D unavailable · Explore the four still views');
}

async function start() {
  const previews = buttons.map(button => button.querySelector('img')!.decode());
  void Promise.all([poster.decode(), ...previews]).then(() => revealPreviews(false), () => revealPreviews(true));
  showProgress(2, 'Loading the river…');
  await afterPaint();
  const gl = canvas.getContext('webgl2', { antialias: true });
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) {
    showStills();
    return;
  }
  canvas.addEventListener('webglcontextlost', showStills);
  showProgress(4, 'Loading the river…');
  const { createRiver } = await import('./river');
  if (failed) return;
  let scheduled = false;
  let ready = false;
  function redraw() {
    if (!ready || failed || scheduled) return;
    scheduled = true;
    requestAnimationFrame(frame);
  }

  showProgress(8, 'Loading the river…');
  const stopTracking = trackRiverDownloads(fraction => {
    showProgress(8 + Math.floor(80 * fraction), fraction === 1 ? 'Preparing the scene…' : 'Loading the river…');
  });
  const river = await createRiver(canvas, gl, redraw).finally(stopTracking);
  if (failed) return;
  showProgress(96, 'Rendering the first view…');
  await afterPaint();
  if (failed) return;
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let time = 6;
  let previous = performance.now();
  const { look } = river;

  function resize() {
    river.resize();
    redraw();
  }

  selectView = snap => {
    if (snap) {
      look.pitch = look.yaw = 0;
      river.reset();
    }
    redraw();
  };
  level.oninput = () => {
    highlight();
    selectView?.(false);
  };
  document.querySelector<HTMLButtonElement>('#reset')!.onclick = () => buttons[1].click();

  function frame(now: number) {
    scheduled = false;
    if (failed) return;
    if (!paused) time += Math.min(Math.max(0, now - previous), 100) / 1000;
    previous = now;
    try {
      river.draw(level.valueAsNumber / 100, time, look);
      if (!paused) redraw();
    } catch (error) {
      console.error(error);
      showStills();
    }
  }

  function updateMotion() {
    motion.querySelector('span')!.textContent = paused ? 'Play' : 'Pause';
    document.querySelector('#symbol')!.setAttribute('d', paused ? 'M7 5l11 7-11 7Z' : 'M8 5v14m8-14v14');
    previous = performance.now();
  }
  motion.onclick = () => {
    paused = !paused;
    updateMotion();
    if (!paused) redraw();
  };

  window.addEventListener('resize', resize);
  updateMotion();
  canvas.hidden = false;
  resize();
  ready = true;
  frame(previous);
  await afterPaint();
  if (failed) return;
  showProgress(100, 'View ready');
  await Promise.allSettled(tide.getAnimations().map(animation => animation.finished));
  if (failed) return;
  poster.hidden = true;
  actions.hidden = depth.hidden = false;
  finishLoading('Drag to look around');
}

start().catch(error => {
  console.error(error);
  showStills();
});
