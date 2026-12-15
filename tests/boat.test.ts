import assert from 'node:assert/strict';
import test from 'node:test';
import { Boat, BOATS, type BoatWorld } from '../src/boating/boat.ts';

const flat: BoatWorld = { surface: () => 0, bed: () => -8, swell: () => 0, cast: () => null };

for (const spec of BOATS) {
  test(`${spec.name} floats, accelerates, turns and coasts`, () => {
    const boat = new Boat(spec);
    boat.place(0, 0, 0, 0);

    function advance(seconds: number, throttle: number, steer: number) {
      const input = { throttle, steer, sprint: false };
      for (let i = 0; i < seconds * 60; i++) boat.update(1 / 60, input, flat);
      assert.ok(Math.abs(boat.position.y) < 0.5);
      assert.ok(Math.abs(boat.roll) < Math.PI / 4);
    }

    advance(5, 0, 0);
    assert.ok(boat.immersed > 0 && boat.immersed < 1);
    assert.ok(Math.abs(boat.pitch) < 0.05);
    advance(40, 1, 0);
    assert.ok(boat.surge > 1);
    advance(12, 1, 1);
    assert.ok(boat.omega.y > 0.05);
    const turningSpeed = boat.surge;
    boat.throttle = 0;
    advance(15, 0, 0);
    assert.ok(boat.surge >= 0 && boat.surge < turningSpeed);
  });
}
