import type { EmailMessage } from './email.service.js';

/** Minimal, readable transactional emails. Every value is HTML-escaped. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function layout(
  title: string,
  paragraphs: string[],
  action?: { label: string; url: string },
): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${escapeHtml(p)}</p>`).join('');
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:#117C59;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">${escapeHtml(action.label)}</a></p><p style="margin:0 0 16px;font-size:12px;color:#5F6B7A">Or paste this link into your browser:<br>${escapeHtml(action.url)}</p>`
    : '';
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#183B2F;background:#F7FAF8;padding:24px"><div style="max-width:520px;margin:auto;background:#fff;border:1px solid #DDE8E1;border-radius:8px;padding:24px"><h1 style="font-size:18px;margin:0 0 16px">${escapeHtml(title)}</h1>${body}${button}<p style="margin:24px 0 0;font-size:12px;color:#5F6B7A">Buildora · One Platform. Every Project. Complete Control.</p></div></body></html>`;
}

function text(paragraphs: string[], action?: { label: string; url: string }): string {
  return [
    ...paragraphs,
    ...(action ? [`${action.label}: ${action.url}`] : []),
    '',
    '— Buildora',
  ].join('\n\n');
}

export function verifyEmailMessage(to: string, name: string, url: string): EmailMessage {
  const p = [
    `Hi ${name},`,
    'Confirm your email address to finish setting up your Buildora account.',
    'This link expires in 24 hours.',
  ];
  const action = { label: 'Verify email', url };
  return {
    to,
    subject: 'Verify your email for Buildora',
    text: text(p, action),
    html: layout('Verify your email', p, action),
  };
}

export function existingAccountMessage(
  to: string,
  loginUrl: string,
  resetUrl: string,
): EmailMessage {
  const p = [
    'Someone tried to create a Buildora account with this email address, but you already have one.',
    `If it was you, sign in at ${loginUrl}. Forgot your password? Reset it at ${resetUrl}.`,
    'If it was not you, you can ignore this email.',
  ];
  return {
    to,
    subject: 'You already have a Buildora account',
    text: text(p),
    html: layout('You already have an account', p),
  };
}

export function resetPasswordMessage(to: string, name: string, url: string): EmailMessage {
  const p = [
    `Hi ${name},`,
    'We received a request to reset your Buildora password.',
    'This link expires in 30 minutes. If you did not ask for this, ignore this email — your password stays the same.',
  ];
  const action = { label: 'Reset password', url };
  return {
    to,
    subject: 'Reset your Buildora password',
    text: text(p, action),
    html: layout('Reset your password', p, action),
  };
}

export function passwordChangedMessage(to: string, name: string): EmailMessage {
  const p = [
    `Hi ${name},`,
    'Your Buildora password was just changed and other devices were signed out.',
    'If this was not you, reset your password immediately and contact your administrator.',
  ];
  return {
    to,
    subject: 'Your Buildora password was changed',
    text: text(p),
    html: layout('Password changed', p),
  };
}

export function invitationMessage(
  to: string,
  organization: string,
  inviter: string,
  url: string,
): EmailMessage {
  const p = [
    `${inviter} invited you to join ${organization} on Buildora.`,
    'This invitation expires in 7 days.',
  ];
  const action = { label: 'Accept invitation', url };
  return {
    to,
    subject: `You're invited to ${organization} on Buildora`,
    text: text(p, action),
    html: layout(`Join ${organization}`, p, action),
  };
}

export function mfaChangedMessage(to: string, name: string, enabled: boolean): EmailMessage {
  const p = enabled
    ? [
        `Hi ${name},`,
        'Two-factor authentication is now ON for your Buildora account. Signing in will ask for a code from your authenticator app.',
        'Keep your recovery codes somewhere safe. If this was not you, reset your password immediately.',
      ]
    : [
        `Hi ${name},`,
        'Two-factor authentication was turned OFF for your Buildora account.',
        'If this was not you, reset your password immediately and contact your administrator.',
      ];
  const title = enabled
    ? 'Two-factor authentication turned on'
    : 'Two-factor authentication turned off';
  return { to, subject: title, text: text(p), html: layout(title, p) };
}

/** A payment receipt sent to the customer, with the PDF attached. */
export function receiptMessage(input: {
  to: string;
  customerName: string;
  organizationName: string;
  receiptNumber: string;
  amount: string;
  pdf: Buffer;
}): EmailMessage {
  const p = [
    `Dear ${input.customerName},`,
    `Thank you for your payment of ${input.amount}. Your receipt ${input.receiptNumber} from ${input.organizationName} is attached as a PDF.`,
    'Please keep it for your records. If anything looks wrong, reply to your relationship manager.',
  ];
  const title = `Payment receipt ${input.receiptNumber}`;
  return {
    to: input.to,
    subject: `${title} — ${input.organizationName}`,
    text: text(p),
    html: layout(title, p),
    attachments: [
      {
        filename: `${input.receiptNumber}.pdf`,
        contentType: 'application/pdf',
        content: input.pdf,
      },
    ],
  };
}

/** Tells a member that an owner started viewing Buildora as them (read-only). */
export function impersonationStartedMessage(input: {
  to: string;
  memberName: string;
  ownerName: string;
  organizationName: string;
  startedAt: Date;
  minutes: number;
}): EmailMessage {
  const when = input.startedAt.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });
  const p = [
    `Hi ${input.memberName},`,
    `${input.ownerName}, an owner of ${input.organizationName}, started viewing Buildora as you on ${when} (IST).`,
    `They see the screens and records that your roles allow, but they cannot change anything while viewing as you. It ends when they stop, or after ${String(input.minutes)} minutes at the latest.`,
    'This is recorded in the organization audit log. If you did not expect it, speak to your organization owner.',
  ];
  return {
    to: input.to,
    subject: `${input.ownerName} is viewing Buildora as you`,
    text: text(p),
    html: layout('An owner is viewing Buildora as you', p),
  };
}
