import * as yup from 'yup';
import { uuidString } from './validation.js';

/**
 * Password policy (docs/SECURITY.md §2, OWASP ASVS V2.1): length over complexity.
 * 10–128 characters, any characters allowed, no composition rules, and not one of
 * the most common passwords. A breached-password (HIBP) check is planned later.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

const COMMON_PASSWORDS = new Set([
  '1234567890',
  '12345678910',
  '123456789a',
  '1q2w3e4r5t',
  'qwertyuiop',
  'password123',
  'password1234',
  'passw0rd123',
  'iloveyou123',
  'welcome123',
  'admin12345',
  'letmein123',
  'qwerty12345',
  'abcdefghij',
  'abc1234567',
  '0987654321',
  '1111111111',
  'aaaaaaaaaa',
  'india12345',
  'buildora123',
]);

export const passwordSchema = yup
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`)
  .test('not-common', 'This password is too common. Choose another.', (v) =>
    v ? !COMMON_PASSWORDS.has(v.toLowerCase()) : true,
  );

const email = yup
  .string()
  .trim()
  .lowercase()
  .email('Enter a valid email address')
  .max(254)
  .required('Email is required');

/** Opaque tokens from email links (base64url, 43 chars for 32 bytes). */
const opaqueToken = yup
  .string()
  .trim()
  .matches(/^[A-Za-z0-9_-]{32,128}$/, 'This link is invalid')
  .required();

export const registerSchema = yup.object({
  fullName: yup.string().trim().min(2).max(150).required('Name is required'),
  email,
  password: passwordSchema
    .required('Password is required')
    .test('not-email', 'Your password must not be your email', function (value) {
      const parent = this.parent as { email?: string };
      return !value || !parent.email || value.toLowerCase() !== parent.email.toLowerCase();
    }),
  /** Registering from an invitation link proves ownership of the invited email. */
  invitationToken: opaqueToken.optional().default(undefined),
});
export type RegisterInput = yup.InferType<typeof registerSchema>;

export const loginSchema = yup.object({
  email,
  // No policy checks on login: never reveal rules that would help guessing.
  password: yup.string().max(PASSWORD_MAX_LENGTH).required('Password is required'),
});
export type LoginInput = yup.InferType<typeof loginSchema>;

export const emailOnlySchema = yup.object({ email });
export const tokenOnlySchema = yup.object({ token: opaqueToken });

export const resetPasswordSchema = yup.object({
  token: opaqueToken,
  password: passwordSchema.required('Password is required'),
});

export const changePasswordSchema = yup.object({
  currentPassword: yup.string().max(PASSWORD_MAX_LENGTH).required('Current password is required'),
  newPassword: passwordSchema
    .required('New password is required')
    .notOneOf([yup.ref('currentPassword')], 'Choose a password different from the current one'),
});

export const createInvitationSchema = yup.object({
  email,
  roleIds: yup.array(uuidString().required()).min(1, 'Choose at least one role').max(10).required(),
});
export type CreateInvitationInput = yup.InferType<typeof createInvitationSchema>;

export const setMemberRolesSchema = yup.object({
  roleIds: yup.array(uuidString().required()).min(1, 'Choose at least one role').max(10).required(),
});

export const setMemberStatusSchema = yup.object({
  status: yup
    .string()
    .oneOf(['ACTIVE', 'SUSPENDED'] as const)
    .required(),
});

/** Phone numbers: digits with an optional leading "+", spaces and dashes allowed between. */
export const PHONE_MIN_LENGTH = 7;
export const PHONE_MAX_LENGTH = 20;
const PHONE_PATTERN = /^\+?[0-9](?:[0-9 -]*[0-9])?$/;

/**
 * PATCH /me — the signed-in user's own profile. Email is not editable here.
 * `phone`: omitted = unchanged; empty string or null = removed.
 */
export const updateProfileSchema = yup.object({
  fullName: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(150, 'Use at most 150 characters')
    .required('Name is required'),
  phone: yup
    .string()
    .trim()
    .transform((value: unknown) => (value === '' ? null : value))
    .nullable()
    .optional()
    .min(PHONE_MIN_LENGTH, `Use at least ${PHONE_MIN_LENGTH} characters`)
    .max(PHONE_MAX_LENGTH, `Use at most ${PHONE_MAX_LENGTH} characters`)
    .matches(PHONE_PATTERN, 'Use digits, spaces or dashes, with an optional leading +')
    .test(
      'enough-digits',
      'Enter a valid phone number',
      (value) => !value || value.replace(/\D/g, '').length >= PHONE_MIN_LENGTH,
    ),
});
export type UpdateProfileInput = yup.InferType<typeof updateProfileSchema>;

export interface MeDto {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  emailVerified: boolean;
  mfaEnabled: boolean;
  lastOrganizationId: string | null;
  /** When the account was created ("member since"), ISO 8601. */
  createdAt: string;
}

export interface SessionDto {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
}

export interface InvitationDto {
  id: string;
  email: string;
  roles: string[];
  invitedBy: string;
  expiresAt: string;
  createdAt: string;
}

/** Public view of an invitation link (shown before signing in). */
export interface InvitationPreviewDto {
  organizationName: string;
  invitedBy: string;
  email: string;
  expiresAt: string;
}
