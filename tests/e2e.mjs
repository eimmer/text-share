import puppeteer from 'puppeteer-core';
const B = 'http://localhost:8080/';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: true });
const errs = [];
async function mk(ua) {
  const ctx = await browser.createBrowserContext(); const p = await ctx.newPage();
  if (ua) await p.setUserAgent(ua);
  p.on('console', m => m.type()==='error' && errs.push(m.text())); p.on('pageerror', e => errs.push(e.message));
  await p.evaluateOnNewDocument(() => localStorage.setItem('ts.brokers', JSON.stringify(['ws://localhost:8080/mqtt'])));
  return p;
}
const wait = (p, fn, arg) => p.waitForFunction(fn, { timeout: 8000 }, arg);
const desk = await mk(); await desk.browserContext().overridePermissions(B, ['notifications']); const phone = await mk('Mozilla/5.0 (Linux; Android 14) Mobile');
await desk.goto(B); await desk.click('#btn-start-pair');
const code = await desk.$eval('#code-text', e => e.textContent);
console.log('qr svg:', !!(await desk.$('#qr svg')));
await new Promise(r=>setTimeout(r,3000)); console.log('status', await desk.$eval('#status', e=>e.dataset.state), errs);
await phone.goto(B + '#k=' + code);
await wait(desk, () => document.querySelector('#qr-wait').textContent.includes('Paired with Phone'));
console.log('pairing hello received; phone url:', phone.url());
await desk.click('#btn-qr-done');
await phone.type('#input-text', 'Your code is 482913');
await phone.click('#btn-send');
await wait(desk, () => document.querySelector('#history .text')?.textContent === 'Your code is 482913');
await desk.bringToFront(); await phone.bringToFront();
await desk.evaluate(() => { document.hasFocus = () => false; });
console.log('basic send ok; phone result:', await phone.$eval('#send-result', e=>e.textContent));
// long message
const big = 'lorem ipsum '.repeat(1500);
await phone.$eval('#input-text', (e, v) => e.value = v, big); await phone.click('#btn-send');
await wait(desk, v => document.querySelector('#history .text')?.textContent === v, big);
await new Promise(r=>setTimeout(r,1000)); console.log('long (chunked) send ok; notifications while unfocused:', await desk.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => n.title + ': ' + n.body.slice(0, 20))));
await desk.evaluate(() => { delete document.hasFocus; });
// reverse direction
await desk.type('#input-text', 'from pc'); await desk.click('#btn-send');
await wait(phone, () => [...document.querySelectorAll('#history li.in .text')].some(e=>e.textContent==='from pc'));
console.log('pc -> phone ok');
// share target via service worker
await phone.reload(); await wait(phone, () => navigator.serviceWorker.controller);
await phone.evaluate(() => { const f = document.createElement('form'); f.method='POST'; f.enctype='multipart/form-data'; f.action='share-target';
  const i = document.createElement('input'); i.name='text'; i.value='shared via menu'; f.append(i); document.body.append(f); f.submit(); });
await wait(desk, () => document.querySelector('#history .text')?.textContent === 'shared via menu');
console.log('share target ok; phone shows:', await phone.$eval('#send-result', e=>e.textContent), phone.url());
// desktop reload catches up without duplicates
await desk.reload(); await wait(desk, () => document.querySelectorAll('#history li').length > 0);
console.log('desk history count after reload:', await desk.$$eval('#history li', l=>l.length));
// offline catch-up: computer closed while phone sends
const dctx = desk.browserContext(); await desk.close();
await phone.$eval('#input-text', e => e.value = 'sent while pc closed'); await phone.click('#btn-send');
await wait(phone, () => document.querySelector('#send-result').textContent.startsWith('Sent'));
const desk2 = await dctx.newPage(); await desk2.goto(B);
await wait(desk2, () => document.querySelector('#history .text')?.textContent === 'sent while pc closed');
console.log('offline catch-up ok; count', await desk2.$$eval('#history li', l=>l.length));
const desk_ = desk2; await desk_.screenshot({ path: '/tmp/desk.png' }); await phone.setViewport({width:400,height:800}); await phone.screenshot({ path: '/tmp/phone.png' });
console.log('errors:', errs);
await browser.close();
