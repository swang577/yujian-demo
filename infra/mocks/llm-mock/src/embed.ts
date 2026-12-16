import { createHash } from "node:crypto";

export function embed(text: string, dimensions: number): number[] {
  const vector = new Array<number>(dimensions);
  let state = createHash("sha256").update(text).digest();
  let offset = 0;
  for (let index = 0; index < dimensions; index += 1) {
    if (offset + 4 > state.length) {
      state = createHash("sha256").update(state).update(Buffer.from(String(index))).digest();
      offset = 0;
    }
    const raw = state.readUInt32BE(offset);
    offset += 4;
    vector[index] = (raw / 0xffffffff) * 2 - 1;
  }
  let sum = 0;
  for (const value of vector) {
    sum += value * value;
  }
  const norm = Math.sqrt(sum) || 1;
  for (let index = 0; index < dimensions; index += 1) {
    vector[index] = (vector[index] ?? 0) / norm;
  }
  return vector;
}
