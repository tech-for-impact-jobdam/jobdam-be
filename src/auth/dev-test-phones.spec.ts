import { randomBytes } from 'node:crypto';
import {
  canUseTestAccounts,
  devLoginPhone,
  phoneMode,
  shouldSeedTestAccounts,
} from './dev-test-phones.js';
import { digest } from './tokens.js';
import { MEMBER_ROLES } from '../db/enums.js';

afterEach(() => vi.unstubAllEnvs());

it('reserves exactly ten login and ten preview numbers for each role', () => {
  vi.stubEnv('JOBDAM_DEPLOY_ENV', 'local');
  for (const [index, role] of MEMBER_ROLES.entries()) {
    for (let slot = 0; slot < 10; slot++) {
      const prefix = `0000000${index + 1}`;
      expect(devLoginPhone(role, slot)).toBe(prefix + '00' + slot);
      expect(phoneMode(prefix + '00' + slot, role)).toBe('login');
      expect(phoneMode(prefix + '10' + slot, role)).toBe('preview');
    }
  }
  for (const phone of ['00000002003', '00000001013']) {
    expect(() => phoneMode(phone, 'SENIOR')).toThrow();
  }
});

it.each([undefined, 'production', 'typo'])(
  'keeps SMS validation in %s',
  (stage) => {
    vi.stubEnv('JOBDAM_DEPLOY_ENV', stage);
    const key = randomBytes(32).toString('hex');
    vi.stubEnv('DEV_API_KEY_SHA256', digest(key));
    expect(shouldSeedTestAccounts()).toBe(false);
    expect(() => phoneMode('00000001003', 'SENIOR', key)).toThrow();
    expect(phoneMode('01012345678', 'SENIOR')).toBe('sms');
  },
);

it('requires the configured key only for dev test numbers', () => {
  vi.stubEnv('JOBDAM_DEPLOY_ENV', 'dev');
  const key = randomBytes(32).toString('hex');
  vi.stubEnv('DEV_API_KEY_SHA256_FILE', undefined);
  vi.stubEnv('DEV_API_KEY_SHA256', digest(key));
  expect(shouldSeedTestAccounts()).toBe(true);
  expect(phoneMode('00000001003', 'SENIOR', key)).toBe('login');
  for (const candidate of [
    undefined,
    '',
    randomBytes(32).toString('hex'),
    key.toUpperCase(),
  ]) {
    expect(() => phoneMode('00000001003', 'SENIOR', candidate)).toThrow();
    expect(phoneMode('01012345678', 'SENIOR', candidate)).toBe('sms');
  }
  vi.stubEnv('DEV_API_KEY_SHA256', undefined);
  expect(canUseTestAccounts(key)).toBe(false);
  vi.stubEnv('DEV_API_KEY_SHA256_FILE', 'missing-dev-digest-file');
  expect(canUseTestAccounts(key)).toBe(false);
});
