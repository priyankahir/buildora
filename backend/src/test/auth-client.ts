import type { Express } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent.js';
import { createDatabaseProbe } from '../database/database-probe.js';
import { sessionAuthenticator } from '../modules/auth/session-authenticator.js';
import { memoryTransport } from '../modules/email/email.service.js';
import type { RateLimitConfig } from '../middlewares/rate-limit.js';
import { testPrisma } from './db.js';
import { buildTestApp, silentLogger, testConfig } from './helpers.js';

/** App wired like production: real session cookies, real CSRF, memory mailbox. */
export function buildAuthTestApp(options: { rateLimits?: Partial<RateLimitConfig> } = {}) {
  const prisma = testPrisma();
  const config = testConfig({ databaseUrl: process.env['DATABASE_URL'] ?? '' });
  const mailbox = memoryTransport();
  const app = buildTestApp({
    config,
    prisma,
    database: createDatabaseProbe(prisma),
    authenticator: sessionAuthenticator(prisma, config, silentLogger),
    emailTransport: mailbox,
    ...(options.rateLimits ? { rateLimits: options.rateLimits } : {}),
  });
  return { app, mailbox, config };
}

/**
 * A browser-like client: keeps cookies between requests and sends the CSRF header,
 * exactly as the web app does.
 */
export class BrowserClient {
  readonly agent: TestAgent;
  private csrf = '';

  constructor(app: Express) {
    this.agent = request.agent(app);
  }

  async init(): Promise<this> {
    const res = await this.agent.get('/api/v1/auth/csrf');
    this.csrf = (res.body as { data: { csrfToken: string } }).data.csrfToken;
    return this;
  }

  get(url: string) {
    return this.agent.get(url);
  }
  post(url: string, body?: object) {
    return this.agent
      .post(url)
      .set('X-CSRF-Token', this.csrf)
      .send(body ?? {});
  }
  put(url: string, body?: object) {
    return this.agent
      .put(url)
      .set('X-CSRF-Token', this.csrf)
      .send(body ?? {});
  }
  patch(url: string, body?: object) {
    return this.agent
      .patch(url)
      .set('X-CSRF-Token', this.csrf)
      .send(body ?? {});
  }
  delete(url: string) {
    return this.agent.delete(url).set('X-CSRF-Token', this.csrf);
  }
}

/** Extract the token from the link in the most recent email to `to`. */
export function tokenFromMail(mailbox: ReturnType<typeof memoryTransport>, to: string): string {
  const message = [...mailbox.sent].reverse().find((m) => m.to === to);
  if (!message) throw new Error(`No email sent to ${to}`);
  const match = /(?:token=|\/invite\/)([A-Za-z0-9_-]{32,})/.exec(message.text);
  if (!match?.[1]) throw new Error(`No token link in email "${message.subject}"`);
  return match[1];
}
