// Core crypto + wire format for Text Share. No DOM access here, so it can be tested in Node.
// Everything that leaves the device is AES-256-GCM ciphertext. The relay only ever sees a
// random-looking topic name and encrypted blobs.

const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = globalThis.crypto.subtle;

export const CHUNK_CHARS = 3500; // small chunks stay under any public broker's message size limit
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64url(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function randomId(n = 9) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

/** A new 256-bit pairing secret, encoded for the QR code / link. */
export function newPairingCode() {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function isValidPairingCode(code) {
  try {
    return typeof code === 'string' && unb64url(code.trim()).length === 32;
  } catch {
    return false;
  }
}

/** Derive the encryption key and the relay topic from the shared secret (HKDF-SHA256). */
export async function deriveSession(code) {
  const secret = unb64url(code.trim());
  if (secret.length !== 32) throw new Error('Bad pairing code');
  const base = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const salt = enc.encode('textshare-v1');
  const key = await subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('message-key') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const topicBits = new Uint8Array(
    await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('relay-topic') }, base, 128),
  );
  const topic = 'ts' + Array.from(topicBits, (b) => b.toString(16).padStart(2, '0')).join('');
  return { key, topic };
}

/**
 * Encrypt a message and return the list of relay payloads (one, or several chunks for long text).
 * Plaintext carries sender id, timestamp and a unique id so receivers can drop echoes, stale and
 * replayed messages. The topic is bound in as additional authenticated data.
 */
export async function seal(session, { text, from, name, kind = 'text' }) {
  const body = JSON.stringify({ v: 1, id: randomId(), kind, from, name, ts: Date.now(), text });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(session.topic) }, session.key, enc.encode(body)),
  );
  const wire = `1.${b64url(iv)}.${b64url(ct)}`;
  if (wire.length <= CHUNK_CHARS) return [wire];
  const parts = [];
  for (let i = 0; i < wire.length; i += CHUNK_CHARS) parts.push(wire.slice(i, i + CHUNK_CHARS));
  const cid = randomId(6);
  return parts.map((p, i) => `c.${cid}.${i}.${parts.length}.${p}`);
}

/** Decrypt one complete wire payload. Throws if it was tampered with or uses another key. */
export async function open(session, wire) {
  const [ver, ivS, ctS] = wire.split('.');
  if (ver !== '1' || !ivS || !ctS) throw new Error('Unknown format');
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: unb64url(ivS), additionalData: enc.encode(session.topic) },
    session.key,
    unb64url(ctS),
  );
  const msg = JSON.parse(dec.decode(pt));
  if (msg.v !== 1 || typeof msg.text !== 'string') throw new Error('Bad message');
  return msg;
}

/** Collects chunks of long messages. feed() returns a complete wire string or null. */
export class Reassembler {
  constructor() {
    this.pending = new Map();
  }
  feed(payload) {
    if (!payload.startsWith('c.')) return payload;
    const m = /^c\.([A-Za-z0-9_-]+)\.(\d+)\.(\d+)\.(.*)$/s.exec(payload);
    if (!m) return null;
    const [, cid, idxS, totalS, part] = m;
    const idx = +idxS, total = +totalS;
    if (total > 500 || idx >= total) return null;
    let entry = this.pending.get(cid);
    if (!entry) {
      entry = { parts: new Array(total), got: 0, at: Date.now() };
      this.pending.set(cid, entry);
    }
    if (entry.parts[idx] === undefined) {
      entry.parts[idx] = part;
      entry.got++;
    }
    // forget half-finished messages after 10 minutes
    for (const [k, e] of this.pending) if (Date.now() - e.at > 600000) this.pending.delete(k);
    if (entry.got < total) return null;
    this.pending.delete(cid);
    return entry.parts.join('');
  }
}
