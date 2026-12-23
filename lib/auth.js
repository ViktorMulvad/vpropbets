import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DUMMY = `${'0'.repeat(32)}:${'0'.repeat(128)}`;

export const auth = {
  token: (bytes) => randomBytes(bytes).toString('base64url'),
  digest: (token) => createHash('sha256').update(token).digest('hex'),
  async hash(password) {
    const salt = randomBytes(16);
    return `${salt.toString('hex')}:${(await derive(password.normalize(), salt, 64, OPTS)).toString('hex')}`;
  },
  // With no stored hash it still does the work, so timing does not reveal who has an account.
  async verify(password, stored) {
    const [salt, key] = (stored || DUMMY).split(':').map((x) => Buffer.from(x, 'hex'));
    return timingSafeEqual(await derive(password.normalize(), salt, 64, OPTS), key) && !!stored;
  },
};
