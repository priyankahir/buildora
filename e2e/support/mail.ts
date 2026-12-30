import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { MAIL_DIR } from './env.js';

/** Undo quoted-printable soft line breaks and =XX escapes (if the message uses them). */
function decode(raw: string): string {
  if (!/Content-Transfer-Encoding:\s*quoted-printable/i.test(raw)) return raw;
  return raw
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function messagesTo(email: string): { subject: string; body: string }[] {
  const files = readdirSync(MAIL_DIR)
    .filter((name) => name.endsWith('.eml'))
    .sort();
  return files
    .map((name) => decode(readFileSync(join(MAIL_DIR, name), 'utf8')))
    .filter((raw) => new RegExp(`^To:.*${email.replace(/[.+]/g, '\\$&')}`, 'mi').test(raw))
    .map((raw) => ({ subject: /^Subject: (.*)$/m.exec(raw)?.[1]?.trim() ?? '', body: raw }));
}

/**
 * Waits for the newest email to `email` whose subject matches, then returns the first link
 * in it that contains `pathPart` (e.g. '/verify-email').
 */
export async function linkFromEmail(email: string, subject: RegExp, pathPart: string) {
  let link = '';
  await expect
    .poll(
      () => {
        const message = messagesTo(email)
          .filter((m) => subject.test(m.subject))
          .at(-1);
        const match = message?.body.match(new RegExp(`https?://[^\\s"<>]*${pathPart}[^\\s"<>]*`));
        link = match?.[0] ?? '';
        return link;
      },
      { message: `email to ${email} matching ${subject}`, timeout: 15_000 },
    )
    .not.toBe('');
  return new URL(link);
}

/** Subjects of every email sent to `email` so far, oldest first. */
export function subjectsTo(email: string): string[] {
  return messagesTo(email).map((m) => m.subject);
}
