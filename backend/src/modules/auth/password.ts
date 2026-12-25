import argon2 from 'argon2';

/**
 * Argon2id with OWASP-recommended minimums (19 MiB memory, 2 iterations,
 * parallelism 1). Parameters are embedded in the hash, so they can be raised later
 * and old hashes upgraded on the next successful login (`needsRehash`).
 */
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false; // malformed hash → treat as mismatch, never throw to the caller
  }
}

export function needsRehash(hash: string): boolean {
  return argon2.needsRehash(hash, OPTIONS);
}

/**
 * A real hash of a random value, used to spend the same time verifying a password
 * when the email does not exist — so response timing does not reveal accounts.
 */
let dummyHash: Promise<string> | undefined;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(`dummy-${Math.random().toString(36)}-${Date.now()}`);
  return dummyHash;
}
