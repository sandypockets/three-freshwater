const statusText = document.querySelector<HTMLElement>('#status')!;
const canvas = document.querySelector('canvas')!;
const poster = document.querySelector<HTMLImageElement>('#poster')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('button[data-view]')];
const actions = document.querySelector<HTMLElement>('.actions')!;
const depth = document.querySelector<HTMLElement>('.depth')!;
const level = document.querySelector<HTMLInputElement>('#level')!;
const motion = document.querySelector<HTMLButtonElement>('#motion')!;
let failed = false;
let selectView: ((snap: boolean) => void) | undefined;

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
  statusText.textContent = '3D unavailable · Explore the four still views';
}

async function start() {
  const gl = canvas.getContext('webgl2', { antialias: true });
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) {
    showStills();
    return;
  }
  canvas.addEventListener('webglcontextlost', showStills);
  const { createRiver } = await import('./river');
  let scheduled = false;
  let ready = false;
  function redraw() {
    if (!ready || failed || scheduled) return;
    scheduled = true;
    requestAnimationFrame(frame);
  }

  const river = await createRiver(canvas, gl, redraw);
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
  if (failed) return;
  poster.hidden = true;
  actions.hidden = depth.hidden = false;
  statusText.textContent = 'Drag to look around';
}

start().catch(error => {
  console.error(error);
  showStills();
});
