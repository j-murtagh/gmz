import { createHmac, timingSafeEqual } from 'crypto';

const SECRET = process.env.TOKEN_SECRET || 'dev-secret-change-me';

export function issueToken(playerId) {
  const payload = `${playerId}:${Date.now()}`;
  const sig = createHmac('sha256', SECRET).update(payload).digest('hex');
  return `${Buffer.from(payload).toString('base64')}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot === -1) return null;
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    const payload = Buffer.from(b64, 'base64').toString('utf8');
    const expected = createHmac('sha256', SECRET).update(payload).digest('hex');
    // Timing-safe compare
    const sigBuf = Buffer.from(sig, 'hex');
    const expBuf = Buffer.from(expected, 'hex');
    if (sigBuf.length !== expBuf.length) return null;
    if (!timingSafeEqual(sigBuf, expBuf)) return null;
    const [playerId] = payload.split(':');
    return playerId;
  } catch {
    return null;
  }
}

export function sanitizeName(name) {
  if (!name || typeof name !== 'string') return null;
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2 || trimmed.length > 20) return null;
  if (!/^[a-zA-Z0-9_\- ]{2,20}$/.test(trimmed)) return null;
  // Basic profanity-safe: reject obvious slurs
  const blocked = /\b(fuck|shit|ass|dick|nigger|faggot)\b/i;
  if (blocked.test(trimmed)) return null;
  return trimmed;
}
