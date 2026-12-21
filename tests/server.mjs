// Static file server + local MQTT broker over WebSocket at /mqtt (stand-in for the public brokers)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import aedesPkg from 'aedes'; import { WebSocketServer, createWebSocketStream } from 'ws';
const root = process.argv[2];
const aedes = (aedesPkg.createBroker ? await aedesPkg.createBroker() : aedesPkg());
const types = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.webmanifest':'application/manifest+json', '.png':'image/png' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'POST') { res.statusCode = 404; return res.end(); }
  const p = path.join(root, u.pathname === '/' ? 'index.html' : u.pathname);
  fs.readFile(p, (e, d) => { if (e) { res.statusCode = 404; return res.end(); } res.setHeader('Content-Type', types[path.extname(p)] || 'application/octet-stream'); res.end(d); });
});
const wss = new WebSocketServer({ server, path: '/mqtt' });
wss.on('connection', (ws) => aedes.handle(createWebSocketStream(ws)));
server.listen(8080, () => console.log('listening'));
