const signature = [0x46, 0x57, 0x44, 1];

export function encodeGrid(bytes: Uint8Array, channels: number, stride: number) {
  const count = bytes.length / channels;
  const validByte = (n: number) => Number.isInteger(n) && n >= 1 && n <= 255;
  if (!Number.isInteger(count) || !validByte(channels) || !validByte(stride) || stride > count) {
    throw new Error('Invalid grid layout');
  }
  const packed = new Uint8Array(bytes.length + 6);
  packed.set([...signature, channels, stride]);
  for (let channel = 0; channel < channels; channel++) {
    let at = 6 + channel * count;
    for (let i = channel; i < bytes.length; i += channels) {
      packed[at++] = bytes[i] - (i < stride * channels ? 0 : bytes[i - stride * channels]);
    }
  }
  return packed;
}

export function decodeGrid(buffer: ArrayBuffer) {
  const packed = new Uint8Array(buffer);
  if (!signature.every((value, i) => packed[i] === value)) return buffer;
  const channels = packed[4], stride = packed[5];
  const count = (packed.length - 6) / channels;
  if (!Number.isInteger(count) || !stride || stride > count) throw new Error('Invalid compressed grid');
  const bytes = new Uint8Array(packed.length - 6);
  for (let channel = 0; channel < channels; channel++) {
    let at = 6 + channel * count;
    for (let i = channel; i < bytes.length; i += channels) {
      bytes[i] = packed[at++] + (i < stride * channels ? 0 : bytes[i - stride * channels]);
    }
  }
  return bytes.buffer;
}
