// Static file server + minimal ntfy mock (POST /topic, GET /topic/sse?since=)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = process.argv[2]; const msgs = []; const subs = new Set(); let n = 0;
const types = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.webmanifest':'application/manifest+json', '.png':'image/png' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/relay/')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const parts = u.pathname.split('/').filter(Boolean); const topic = parts[1];
    if (req.method === 'POST') { let b=''; req.on('data', d=>b+=d); req.on('end', () => {
      const m = { id: 'm'+(++n), time: Date.now()/1000|0, event:'message', topic, message: b };
      msgs.push(m); for (const s of subs) if (s.topic===topic) s.res.write(`data: ${JSON.stringify(m)}\n\n`);
      res.end(JSON.stringify(m)); }); return; }
    if (parts[2] === 'sse') {
      res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-cache' }); res.flushHeaders();
      const since = u.searchParams.get('since'); let i = msgs.findIndex(m=>m.id===since);
      const backlog = i>=0 ? msgs.slice(i+1) : msgs; for (const m of backlog) if (m.topic===topic) res.write(`data: ${JSON.stringify(m)}\n\n`);
      const s = { topic, res }; subs.add(s); req.on('close', ()=>subs.delete(s)); return; }
  }
  let p = path.join(root, u.pathname === '/' ? 'index.html' : u.pathname);
  if (req.method==='POST') { res.statusCode=404; return res.end(); }
  fs.readFile(p, (e, d) => { if (e) { res.statusCode=404; return res.end(); } res.setHeader('Content-Type', types[path.extname(p)]||'application/octet-stream'); res.end(d); });
}).listen(8080, () => console.log('listening'));
