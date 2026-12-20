import * as C from '../core.js';
import assert from 'node:assert';
const code = C.newPairingCode();
assert(C.isValidPairingCode(code)); assert(!C.isValidPairingCode('abc'));
const a = await C.deriveSession(code), b = await C.deriveSession(code);
assert.equal(a.topic, b.topic); assert.match(a.topic, /^ts[0-9a-f]{32}$/);
const [w] = await C.seal(a, { text: 'hello 👋', from: 'p', name: 'Phone' });
const m = await C.open(b, w); assert.equal(m.text, 'hello 👋'); assert.equal(m.kind, 'text');
// wrong key fails
const other = await C.deriveSession(C.newPairingCode());
await assert.rejects(C.open(other, w));
// tamper fails
const t = w.slice(0, -3) + (w.at(-3) === 'A' ? 'B' : 'A') + w.slice(-2);
await assert.rejects(C.open(b, t));
// chunking
const big = 'x'.repeat(20000) + 'é';
const parts = await C.seal(a, { text: big, from: 'p' });
assert(parts.length > 1 && parts.every(p => p.length < 4096));
const r = new C.Reassembler(); let out = null;
for (const p of parts.reverse()) out = r.feed(p) ?? out;
assert.equal((await C.open(b, out)).text, big);
console.log('core tests passed, chunks:', parts.length);
