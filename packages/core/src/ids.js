import { randomUUID, createHash } from 'node:crypto';

export const uuid = () => randomUUID();

const NS = '6f1b8a3e-5c2d-4e7f-9a10-5d4c3b2a1f00';
/** UUID v5 déterministe (utilisé par les données de démo pour rester idempotentes). */
export function uuidFrom(name) {
  const ns = Buffer.from(NS.replace(/-/g, ''), 'hex');
  const h = createHash('sha1').update(Buffer.concat([ns, Buffer.from(name, 'utf8')])).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
