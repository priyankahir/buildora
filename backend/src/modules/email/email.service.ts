import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { AppConfig } from '../../config/env.js';
import { uuidv7 } from '../../shared/ids.js';
import type { Logger } from '../../shared/logger.js';

export interface EmailAttachment {
  /** Shown to the recipient; plain ASCII (no quotes or line breaks). */
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
}

/** Base64 body lines of at most 76 characters (RFC 2045). */
function base64Lines(content: Buffer): string {
  return (content.toString('base64').match(/.{1,76}/g) ?? []).join('\r\n');
}

const safeFilename = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '_');

export interface EmailTransport {
  send(message: EmailMessage & { from: string }): Promise<void>;
}

/**
 * Development transport: writes each email as an .eml file you can open in any mail
 * client. Emails contain sign-in links, so they are NEVER written to the logs.
 */
export function fileTransport(dir: string, logger: Logger): EmailTransport {
  const target = resolve(dir);
  return {
    async send(message) {
      await mkdir(target, { recursive: true });
      const file = join(target, `${new Date().toISOString().replaceAll(':', '-')}-${uuidv7()}.eml`);
      const boundary = `b-${uuidv7()}`;
      const alternative = [
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
        '',
        `--${boundary}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        message.text,
        `--${boundary}`,
        'Content-Type: text/html; charset=utf-8',
        '',
        message.html,
        `--${boundary}--`,
      ];
      const attachments = message.attachments ?? [];
      const mixed = `m-${uuidv7()}`;
      const body =
        attachments.length === 0
          ? alternative
          : [
              `Content-Type: multipart/mixed; boundary="${mixed}"`,
              '',
              `--${mixed}`,
              ...alternative,
              ...attachments.flatMap((a) => [
                `--${mixed}`,
                `Content-Type: ${a.contentType}; name="${safeFilename(a.filename)}"`,
                'Content-Transfer-Encoding: base64',
                `Content-Disposition: attachment; filename="${safeFilename(a.filename)}"`,
                '',
                base64Lines(a.content),
              ]),
              `--${mixed}--`,
            ];
      const eml = [
        `From: ${message.from}`,
        `To: ${message.to}`,
        `Subject: ${message.subject}`,
        'MIME-Version: 1.0',
        ...body,
        '',
      ].join('\r\n');
      await writeFile(file, eml, 'utf8');
      logger.info({ subject: message.subject, file }, 'Email written to development mailbox');
    },
  };
}

/** Test transport: keeps messages in memory for assertions. */
export function memoryTransport(): EmailTransport & { sent: EmailMessage[]; clear(): void } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    send(message) {
      sent.push(message);
      return Promise.resolve();
    },
    clear() {
      sent.length = 0;
    },
  };
}

export function createEmailTransport(config: AppConfig, logger: Logger): EmailTransport {
  return config.email.transport === 'memory'
    ? memoryTransport()
    : fileTransport(config.email.fileDir, logger);
}

/**
 * Sends mail without failing the user's request: delivery problems are logged and
 * the user can use "resend". (A BullMQ queue with retries replaces this in Phase 9.)
 */
export function createEmailService(transport: EmailTransport, from: string, logger: Logger) {
  return {
    async send(message: EmailMessage): Promise<void> {
      try {
        await transport.send({ ...message, from });
      } catch (err) {
        logger.error({ err, subject: message.subject }, 'Email delivery failed');
      }
    },
  };
}

export type EmailService = ReturnType<typeof createEmailService>;
