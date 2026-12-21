// Relay transport over free public MQTT brokers (no account needed).
// Works across networks (Wi-Fi, cellular, different houses). Brokers only ever see ciphertext on a
// random-looking topic. We connect to two independent brokers at once and send through both, so
// one being down doesn't stop delivery; receivers drop the duplicate copy.
//
// Catch-up when a device was closed: each device keeps a persistent MQTT session (QoS 1), so brokers queue messages for it, and the latest message is also kept as "retained".
import mqtt from './vendor/mqtt.esm.js';

export const DEFAULT_BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

const SEND_WAIT_MS = 8000;

export class Relay {
  constructor({ brokers, topic, clientId, onPayload, onStatus }) {
    this.brokers = brokers && brokers.length ? brokers : DEFAULT_BROKERS;
    this.topic = 'textshare/' + topic;
    this.clientId = clientId;
    this.onPayload = onPayload;
    this.onStatus = onStatus || (() => {});
    this.clients = [];
  }

  start() {
    this.stop();
    this.onStatus('connecting');
    this.clients = this.brokers.map((url) => {
      const c = mqtt.connect(url, {
        clientId: this.clientId,
        clean: false,
        protocolVersion: 4, // MQTT 3.1.1: supported everywhere; brokers keep the session for us
        keepalive: 30,
        reconnectPeriod: 4000,
        connectTimeout: 10000,
      });
      c.on('connect', () => {
        c.subscribe(this.topic, { qos: 1 });
        this.updateStatus();
      });
      c.on('close', () => this.updateStatus());
      c.on('offline', () => this.updateStatus());
      c.on('error', () => {}); // reconnect handles it
      c.on('message', (_topic, buf) => {
        if (buf.length) this.onPayload(new TextDecoder().decode(buf));
      });
      return c;
    });
  }

  updateStatus() {
    this.onStatus(this.clients.some((c) => c.connected) ? 'online' : 'offline');
  }

  /** Reconnect now (e.g. when the page becomes visible or the network comes back). */
  kick() {
    for (const c of this.clients) if (!c.connected && !c.reconnecting) c.reconnect();
  }

  stop() {
    for (const c of this.clients) c.end(true);
    this.clients = [];
  }

  async waitForAny() {
    if (this.clients.some((c) => c.connected)) return;
    this.kick();
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        cleanup();
        reject(new Error("can't reach the relay, check your internet connection"));
      }, SEND_WAIT_MS);
      const onConnect = () => {
        cleanup();
        resolve();
      };
      const cleanup = () => {
        clearTimeout(t);
        for (const c of this.clients) c.off('connect', onConnect);
      };
      for (const c of this.clients) c.on('connect', onConnect);
    });
  }

  /** Publish via every connected broker; succeeds if at least one confirms delivery. */
  async publish(payload, { retain = false } = {}) {
    await this.waitForAny();
    const live = this.clients.filter((c) => c.connected);
    const results = await Promise.allSettled(
      live.map((c) => c.publishAsync(this.topic, payload, { qos: 1, retain })),
    );
    if (!results.some((r) => r.status === 'fulfilled')) throw new Error('relay did not confirm, try again');
  }
}
