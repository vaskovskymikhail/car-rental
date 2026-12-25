import crypto from 'node:crypto';
import config from '../config/index.js';

const KEY = Buffer.from(config.encryptionKey, 'hex');
if (KEY.length !== 32) throw new Error('ENCRYPTION_KEY должен содержать 64 шестнадцатеричных символа');

/** Возвращает строку вида iv:tag:шифртекст (base64) */
export function encrypt(plain) {
  if (plain === null || plain === undefined || plain === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, data].map((b) => b.toString('base64')).join(':');
}

export function decrypt(packed) {
  if (!packed) return '';
  const [iv, tag, data] = packed.split(':').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/** Маскирует документ для отображения: МР1234567 -> МР*****67 */
export function mask(value) {
  if (!value) return '';
  return value.length <= 4 ? '****' : value.slice(0, 2) + '*'.repeat(value.length - 4) + value.slice(-2);
}
