import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { fail } from './errors.js';

export function hashPin(pin) {
  if (!/^\d{4,8}$/.test(String(pin))) fail('VALIDATION', 'Le code PIN doit contenir 4 à 8 chiffres');
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(String(pin), salt, 32).toString('hex')}`;
}
export function verifyPin(pin, hash) {
  const [, saltHex, keyHex] = String(hash).split('$');
  if (!saltHex || pin === undefined || pin === null) return false;
  const key = scryptSync(String(pin), Buffer.from(saltHex, 'hex'), 32);
  return timingSafeEqual(key, Buffer.from(keyHex, 'hex'));
}
