import { newPairingCode, isValidPairingCode, deriveSession, seal, open, Reassembler, randomId, MAX_AGE_MS } from './core.js';
import { Relay } from './relay.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d = null) {
    const v = localStorage.getItem('ts.' + k);
    return v === null ? d : JSON.parse(v);
  },
  set(k, v) {
    localStorage.setItem('ts.' + k, JSON.stringify(v));
  },
  del(k) {
    localStorage.removeItem('ts.' + k);
  },
};

const isMobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
const SHARE_CACHE = 'textshare-share';
const HISTORY_MAX = 50;

let session = null;
let relay = null;
let reassembler = new Reassembler();
let pendingCopy = null;
let deviceId = store.get('deviceId');
if (!deviceId) {
  deviceId = randomId();
  store.set('deviceId', deviceId);
}
if (!store.get('name')) store.set('name', isMobile ? 'Phone' : 'Computer');
if (store.get('autocopy') === null) store.set('autocopy', !isMobile);

// ---------- views ----------

function show(view) {
  for (const v of ['setup', 'qr', 'main']) $('view-' + v).hidden = v !== view;
}

function toast(msg, ms = 2500) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

function setStatus(s) {
  const el = $('status');
  el.hidden = false;
  el.dataset.state = s;
  el.textContent = { online: 'Connected', connecting: 'Connecting…', offline: 'Offline, retrying…' }[s] || s;
}

// ---------- history ----------

function loadHistory() {
  return store.get('history', []);
}

function saveHistory(h) {
  store.set('history', h.slice(0, HISTORY_MAX));
}

function addHistory(item) {
  const h = loadHistory();
  h.unshift(item);
  saveHistory(h);
  renderHistory();
}

function renderHistory() {
  const h = loadHistory();
  const ul = $('history');
  ul.replaceChildren();
  $('history-empty').hidden = h.length > 0;
  for (const item of h) {
    const li = document.createElement('li');
    li.className = item.dir === 'out' ? 'out' : 'in';
    const meta = document.createElement('div');
    meta.className = 'meta';
    const when = new Date(item.ts).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
    meta.textContent = (item.dir === 'out' ? 'Sent' : `From ${item.name || 'device'}`) + ' · ' + when;
    const text = document.createElement('div');
    text.className = 'text';
    text.textContent = item.text; // never innerHTML: incoming text is untrusted
    const btn = document.createElement('button');
    btn.textContent = 'Copy';
    btn.addEventListener('click', async () => {
      if (await copy(item.text)) toast('Copied');
    });
    li.append(meta, text, btn);
    ul.append(li);
  }
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ---------- session ----------

async function startSession(code) {
  if (relay) relay.stop();
  session = await deriveSession(code);
  reassembler = new Reassembler();
  relay = new Relay({
    brokers: store.get('brokers'), // optional override, mainly for testing
    topic: session.topic,
    clientId: 'ts' + session.topic.slice(2, 10) + '-' + deviceId,
    onPayload: handlePayload,
    onStatus: setStatus,
  });
  relay.start();
}

function seen(id) {
  const ids = store.get('seen', []);
  if (ids.includes(id)) return true;
  ids.push(id);
  store.set('seen', ids.slice(-300));
  return false;
}

async function handlePayload(payload) {
  const wire = reassembler.feed(payload);
  if (!wire) return;
  let msg;
  try {
    msg = await open(session, wire);
  } catch {
    return; // not ours, corrupted, or tampered with: ignore
  }
  if (msg.from === deviceId || seen(msg.id)) return;
  if (Math.abs(Date.now() - msg.ts) > MAX_AGE_MS) return;

  if (msg.kind === 'hello') {
    $('qr-wait').textContent = `Paired with ${msg.name || 'your device'} ✓`;
    toast(`Paired with ${msg.name || 'your device'}`);
    return;
  }
  if (msg.kind !== 'text') return;

  addHistory({ dir: 'in', text: msg.text, name: msg.name, ts: msg.ts });
  if (store.get('autocopy')) {
    if (document.hasFocus() && (await copy(msg.text))) toast('Received and copied to clipboard');
    else pendingCopy = msg.text; // browsers only allow clipboard writes while focused
  } else {
    toast('Text received');
  }
  if (!document.hidden && document.hasFocus()) return; // they're looking at it already
  showNotification(`Text from ${msg.name || 'your other device'}`, msg.text);
}

const canNotify = () => 'Notification' in window && 'serviceWorker' in navigator;

async function showNotification(title, body) {
  if (!canNotify() || Notification.permission !== 'granted') return;
  const opts = { body: body.slice(0, 300), icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'textshare-' + Date.now() };
  // Prefer the service worker: it works everywhere, including Android where `new Notification` throws.
  // If there's no active worker (e.g. Firefox private windows), fall back to a page notification.
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 1500))]);
  try {
    if (reg) return await reg.showNotification(title, opts);
  } catch {}
  try {
    const n = new Notification(title, opts);
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {}
}

function renderNotifyUi() {
  const p = canNotify() ? Notification.permission : 'unsupported';
  $('notify-hint').hidden = p !== 'default';
  $('notify-state').textContent = {
    granted: 'On',
    denied: 'Blocked. Allow notifications for this site in your browser settings.',
    default: 'Off',
    unsupported: 'Not supported in this browser',
  }[p];
  $('btn-notify-settings').hidden = p !== 'default';
  $('btn-notify-test').hidden = p !== 'granted';
}

async function askNotify() {
  const p = await Notification.requestPermission();
  renderNotifyUi();
  if (p === 'granted') showNotification('Notifications are on', 'You will see incoming text here when Text Share is in the background.');
}

async function send(text, kind = 'text') {
  if (!session) throw new Error('Not paired');
  const payloads = await seal(session, { text, kind, from: deviceId, name: store.get('name') });
  // Keep the latest message on the relay as well, so a device that was offline still gets it.
  const retain = kind === 'text' && payloads.length === 1;
  for (const p of payloads) await relay.publish(p, { retain });
}

// ---------- pairing ----------

function readHashCode() {
  const m = /[#&]k=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search); // keep the secret out of history
  return isValidPairingCode(m[1]) ? m[1] : null;
}

async function pairWith(code, { announce }) {
  store.set('code', code);
  store.set('seen', []);
  await startSession(code);
  enterMain();
  if (announce) {
    try {
      await send('', 'hello');
    } catch {}
    toast('Paired ✓');
  }
}

function pairingLink(code) {
  return new URL('./#k=' + code, location.href).href;
}

async function showQr() {
  let code = store.get('code');
  if (!code) {
    code = newPairingCode();
    store.set('code', code);
    await startSession(code);
  }
  const qr = qrcode(0, 'M');
  qr.addData(pairingLink(code));
  qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
  $('code-text').textContent = code;
  $('qr-wait').textContent = 'Waiting for your phone…';
  show('qr');
}

// ---------- main view ----------

function enterMain() {
  show('main');
  renderHistory();
  $('input-name').value = store.get('name');
  $('input-autocopy').checked = !!store.get('autocopy');
  renderNotifyUi();
}

let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  if (isMobile) $('install-hint').hidden = false;
});
$('btn-install').addEventListener('click', async () => {
  $('install-hint').hidden = true;
  if (installEvent) {
    installEvent.prompt();
    installEvent = null;
  }
});

$('btn-notify').addEventListener('click', askNotify);
$('btn-notify-settings').addEventListener('click', askNotify);
$('btn-notify-test').addEventListener('click', () => {
  toast('Test notification in 5 seconds. Switch to another app now.', 4000);
  setTimeout(() => showNotification('Text Share test', 'If you can see this, notifications work.'), 5000);
});

$('btn-start-pair').addEventListener('click', showQr);
$('btn-show-qr').addEventListener('click', showQr);
$('btn-qr-done').addEventListener('click', enterMain);

$('form-code').addEventListener('submit', async (e) => {
  e.preventDefault();
  let v = $('input-code').value.trim();
  const fromLink = /[#&]k=([A-Za-z0-9_-]+)/.exec(v);
  if (fromLink) v = fromLink[1];
  if (!isValidPairingCode(v)) return toast("That code doesn't look right");
  await pairWith(v, { announce: true });
});

$('form-send').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('input-text').value;
  if (!text.trim()) return;
  await doSend(text);
});

async function doSend(text) {
  const btn = $('btn-send');
  btn.disabled = true;
  $('send-result').textContent = 'Sending…';
  try {
    await send(text);
    addHistory({ dir: 'out', text, ts: Date.now() });
    $('input-text').value = '';
    $('send-result').textContent = 'Sent ✓';
  } catch (err) {
    $('input-text').value = text;
    $('send-result').textContent = `Not sent: ${err.message || 'network error'}. Press Send to retry.`;
  } finally {
    btn.disabled = false;
  }
}

$('btn-paste').addEventListener('click', async () => {
  try {
    $('input-text').value = await navigator.clipboard.readText();
  } catch {
    toast('Clipboard not available, paste manually');
  }
});

$('input-name').addEventListener('change', (e) => store.set('name', e.target.value.trim() || (isMobile ? 'Phone' : 'Computer')));
$('input-autocopy').addEventListener('change', (e) => store.set('autocopy', e.target.checked));
$('btn-clear').addEventListener('click', () => {
  saveHistory([]);
  renderHistory();
});
$('btn-unpair').addEventListener('click', () => {
  if (relay) relay.stop();
  relay = session = null;
  for (const k of ['code', 'seen', 'history']) store.del(k);
  $('status').hidden = true;
  show('setup');
});

// Copy text that arrived while the window was in the background, once it's focused.
window.addEventListener('focus', async () => {
  if (pendingCopy && (await copy(pendingCopy))) {
    pendingCopy = null;
    toast('Latest text copied to clipboard');
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && relay) relay.kick();
});
window.addEventListener('online', () => relay && relay.kick());

// ---------- Share menu (Web Share Target) ----------

async function takeSharedText() {
  if (!('caches' in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const res = await cache.match('pending');
  if (!res) return null;
  await cache.delete('pending');
  history.replaceState(null, '', location.pathname);
  const { title, text, url } = await res.json();
  // Some apps put the content in "title" or "url" instead of "text".
  return [text, url].filter(Boolean).join('\n') || title || '';
}

// ---------- boot ----------

async function boot() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('sw.js');
    } catch {}
  }
  const linkCode = readHashCode();
  if (linkCode) {
    await pairWith(linkCode, { announce: true });
  } else if (store.get('code')) {
    await startSession(store.get('code'));
    enterMain();
  } else {
    show('setup');
  }

  const shared = await takeSharedText();
  if (shared) {
    if (!session) {
      toast('Pair with your computer first');
    } else {
      $('input-text').value = shared;
      await doSend(shared);
      if ($('send-result').textContent.startsWith('Sent')) $('send-result').textContent = 'Sent to your computer ✓';
    }
  }
}

boot();
