export class GameKeys extends Set<string> {
  readonly touch = new Set<string>();
  steer = 0;
  readonly pressure = { w: 1, s: 1 };
  override has(key: string) { return super.has(key) || this.touch.has(key); }
}

export function pedal(keys: Set<string>, key: 'w' | 's') {
  if (keys.has(key === 'w' ? 'arrowup' : 'arrowdown')) return 1;
  if (keys instanceof GameKeys && keys.touch.has(key)) return keys.pressure[key];
  return Number(keys.has(key));
}

export function steering(keys: Set<string>) {
  if (keys instanceof GameKeys && keys.steer) return keys.steer;
  return Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('arrowleft'));
}
