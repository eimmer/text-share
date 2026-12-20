// Relay transport over ntfy (https://ntfy.sh by default, free, no account).
// It works across networks (Wi-Fi, cellular, different houses). The relay only sees ciphertext.
// ntfy keeps messages for ~12 hours, so a computer that was closed catches up when reopened.

export const DEFAULT_RELAY = 'https://ntfy.sh';

export class Relay {
  constructor({ base, topic, since, onPayload, onStatus }) {
    this.base = base.replace(/\/+$/, '');
    this.topic = topic;
    this.since = since || '1h';
    this.onPayload = onPayload;
    this.onStatus = onStatus || (() => {});
    this.es = null;
    this.retry = 1000;
    this.stopped = false;
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  connect() {
    if (this.stopped) return;
    this.onStatus('connecting');
    const url = `${this.base}/${encodeURIComponent(this.topic)}/sse?since=${encodeURIComponent(this.since)}`;
    const es = new EventSource(url);
    this.es = es;
    es.onopen = () => {
      this.retry = 1000;
      this.onStatus('online');
    };
    es.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (m.event !== 'message' || typeof m.message !== 'string') return;
      this.since = m.id; // resume from here after a reconnect
      this.onPayload(m.message, m.id);
    };
    es.onerror = () => {
      // Reconnect ourselves so the "since" cursor is current and we don't replay old messages.
      es.close();
      if (this.stopped) return;
      this.onStatus('offline');
      setTimeout(() => this.connect(), this.retry);
      this.retry = Math.min(this.retry * 2, 30000);
    };
  }

  /** Reconnect now (e.g. when the page becomes visible or the network comes back). */
  kick() {
    if (this.stopped) return;
    if (!this.es || this.es.readyState === EventSource.CLOSED) {
      this.retry = 1000;
      this.connect();
    }
  }

  stop() {
    this.stopped = true;
    if (this.es) this.es.close();
  }

  async publish(payload) {
    // Plain text body and no custom headers keeps this a CORS "simple request" (no preflight).
    const res = await fetch(`${this.base}/${encodeURIComponent(this.topic)}`, {
      method: 'POST',
      body: payload,
    });
    if (!res.ok) {
      const err = new Error(res.status === 429 ? 'Relay rate limit hit, try again in a few seconds' : `Relay error ${res.status}`);
      err.status = res.status;
      throw err;
    }
  }
}
