import { buildBridge } from './bridges';

self.onmessage = (event: MessageEvent<Parameters<typeof buildBridge>>) => {
  const part = buildBridge(...event.data);
  const transfer = Array.from(part.slots.values()).flatMap(slot =>
    [slot.positions, slot.colors, slot.normals, slot.uvs, slot.indices].map(attribute => attribute.buffer),
  );
  self.postMessage(part, { transfer });
};
