import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

// OWASP's scrypt settings for low memory: about 16 MB per hash, so a burst of
// signups can't use up a small server's memory.
const COST: ScryptOptions = { N: 2 ** 14, r: 8, p: 5 };
const KEY_LENGTH = 32;

// Node hashes on 4 shared threads, which token checks and files need too.
// Using at most 3 keeps the site quick while many fans sign up or log in.
const MAX_AT_ONCE = 3;
let running = 0;
const queue: (() => void)[] = [];

/** Runs work that hashes a password, after waiting for a free place. */
export async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running < MAX_AT_ONCE) running += 1;
  else await new Promise<void>((resolve) => queue.push(resolve));
  try {
    return await work();
  } finally {
    // Hand this place to the next in line, or free it.
    const next = queue.shift();
    if (next) next();
    else running -= 1;
  }
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, COST, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** Returns "salt:hash". The random salt makes equal passwords hash differently. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const expected = Buffer.from(key, "hex");
  const actual = await derive(password, Buffer.from(salt, "hex"));
  // Takes the same time wherever the first difference is.
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
