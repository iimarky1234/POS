import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Reads a `.env` file into `process.env` without overwriting already-defined variables.
 */
export function loadEnvFile(envPath?: string): void {
  const targetPath = envPath ? path.resolve(envPath) : path.resolve(process.cwd(), '.env');
  let raw: string;
  try {
    raw = fs.readFileSync(targetPath, 'utf8');
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return;
    }
    throw err;
  }

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const body = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = body.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = body.slice(0, eqIndex).trim();
    if (!key) continue;

    let value = body.slice(eqIndex + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/**
 * Resolves the required access token fail-closed; throws if missing or blank.
 */
export function resolveAccessToken(overrideToken?: string): string {
  const token = (overrideToken ?? process.env.POS_ACCESS_TOKEN ?? '').trim();
  if (!token) {
    throw new Error(
      'POS_ACCESS_TOKEN is required to start the server (fail-closed). Set POS_ACCESS_TOKEN in the environment or .env file.'
    );
  }
  return token;
}

/**
 * Compares candidate and expected tokens in constant time over fixed-length SHA-256 digests.
 */
export function isTokenValid(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}
