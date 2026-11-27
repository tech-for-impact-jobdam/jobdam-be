import {
  MEMBER_ROLES,
  type MemberRole,
  type PhoneAuthType,
} from '../db/enums.js';
import { invalid } from './auth-error.js';
import { digest } from './tokens.js';

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid(field);
  return value as Record<string, unknown>;
}
function requiredText(value: unknown, field: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    invalid(field);
  return value.trim();
}

export function challengeInput(value: unknown) {
  const { phone, role, authType } = object(value, 'body');
  if (typeof phone !== 'string' || !/^\d{3}-?\d{4}-?\d{4}$/.test(phone))
    invalid('phone');
  if (!MEMBER_ROLES.some((r) => r === role)) invalid('role');
  const normalized = phone.replaceAll('-', '');
  if (
    role === 'SENIOR'
      ? authType !== undefined
      : authType !== 'LOGIN' && authType !== 'SIGNUP'
  )
    invalid('authType');
  return {
    phone: normalized,
    role: role as MemberRole,
    authType: (authType ?? null) as PhoneAuthType | null,
  };
}
export function verificationInput(value: unknown) {
  const { phoneVerificationId, code } = object(value, 'body');
  if (
    typeof phoneVerificationId !== 'string' ||
    !/^[1-9]\d*$/.test(phoneVerificationId) ||
    !Number.isSafeInteger(Number(phoneVerificationId))
  )
    invalid('phoneVerificationId');
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) invalid('code');
  return { id: Number(phoneVerificationId), code };
}

export function registrationInput(role: MemberRole, value: unknown) {
  const body = object(value, 'body');
  const consents = object(body.consents, 'consents');
  const fields =
    role === 'SENIOR'
      ? ['name', 'consents']
      : [
          role === 'ORG_STAFF' ? 'organizationName' : 'companyName',
          'contactName',
          'consents',
          'email',
        ];
  const purposes =
    role === 'SENIOR'
      ? ['terms', 'privacy']
      : ['terms', 'privacy', 'marketing'];
  for (const field of Object.keys(body))
    if (!fields.includes(field)) invalid(field);
  for (const field of Object.keys(consents))
    if (!purposes.includes(field)) invalid('consents.' + field);
  if (consents.terms !== true) invalid('consents.terms');
  if (consents.privacy !== true) invalid('consents.privacy');
  if (
    consents.marketing !== undefined &&
    (role === 'SENIOR' || typeof consents.marketing !== 'boolean')
  )
    invalid('consents.marketing');
  const nameField = role === 'SENIOR' ? 'name' : 'contactName';
  const name = requiredText(body[nameField], nameField, 50);
  let affiliation: string | null = null;
  if (role !== 'SENIOR') {
    const field = role === 'ORG_STAFF' ? 'organizationName' : 'companyName';
    affiliation = requiredText(body[field], field, 100);
  }
  let email: string | null = null;
  if (role !== 'SENIOR' && body.email != null) {
    email = requiredText(body.email, 'email', 100);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('email');
  }
  // A fixed JSON key order ignores formatting but preserves omitted vs. null
  // fields and the original input values when comparing signup retries.
  const bodyHash = digest(JSON.stringify(body, [...fields, ...purposes]));
  return {
    name,
    affiliation,
    email,
    marketing: consents.marketing === true,
    bodyHash,
  };
}

export function idempotencyKey(value: unknown) {
  return requiredText(value, 'Idempotency-Key', 255);
}

export function readCookie(header: string | undefined, name: string) {
  const parts = header
    ?.split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + '='));
  if (parts?.length !== 1) return null;
  const token = parts[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}
