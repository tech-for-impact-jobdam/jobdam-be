import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'node:crypto';
import { readSecretEnv } from '../db/database.config.js';
import { AuthError } from './auth-error.js';

export const token = () => randomBytes(32).toString('base64url');
export const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function key(name: string) {
  const value = readSecretEnv(name);
  if (!value || !/^[a-fA-F0-9]{64}$/.test(value))
    throw new AuthError(
      503,
      'AUTH_UNAVAILABLE',
      '인증 서비스를 준비 중입니다.',
    );
  return Buffer.from(value, 'hex');
}
export function otpHash(id: number, code: string) {
  return createHmac('sha256', key('AUTH_OTP_KEY'))
    .update(String(id) + ':' + code)
    .digest('hex');
}
export function sealSession(value: string, verificationId: number) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key('AUTH_REPLAY_KEY'), iv);
  cipher.setAAD(Buffer.from(String(verificationId)));
  const ciphertext = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
    'base64url',
  );
}
export function openSession(sealed: string, verificationId: number) {
  const bytes = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key('AUTH_REPLAY_KEY'),
    bytes.subarray(0, 12),
  );
  decipher.setAAD(Buffer.from(String(verificationId)));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]).toString('utf8');
}
