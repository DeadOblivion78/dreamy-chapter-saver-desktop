'use strict';
// A stand-in for dreamy-translations.com used by the automated tests. Chapters
// 0..LAST exist; their text is inserted by script after a delay, as the real
// site's client rendering does, and each has two images served slowly.
const https = require('node:https');
const zlib = require('node:zlib');

function png(seed) {
 const w = 64, h = 64, raw = Buffer.alloc((w * 3 + 1) * h);
 for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const o = y * (w * 3 + 1) + 1 + x * 3;
  raw[o] = (x * 4 + seed * 37) & 255; raw[o + 1] = (y * 4) & 255; raw[o + 2] = (seed * 91) & 255;
 }
 const crcTable = Array.from({length: 256}, (_, n) => {let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;});
 const crc = buf => {let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;};
 const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
 };
 const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
 return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function start({key, cert, port = 0, last = 12, pageDelay = 600, renderDelay = 500, imageDelay = 400, locked = [], gridLayout = [], contentsLayout = [], hiddenBoxes = [], streaming = [], tinyChapters = []}) {
 // The page scripts React's streaming renderer emits ($RB/$RV/$RC, copied from
 // a real page): the chapter arrives in a hidden box and is moved into place
 // from a requestAnimationFrame callback.
 const reactStream = require('node:fs').readFileSync(require('node:path').join(__dirname, 'react-stream.js.txt'), 'utf8');
 const visits = [];
 const server = https.createServer({key, cert}, (req, res) => {
  const url = new URL(req.url, 'https://dreamy-translations.com');
  visits.push(url.pathname);
  const send = (status, type, body, delay = 0) => setTimeout(() => {
   res.writeHead(status, {'content-type': type, 'cache-control': 'no-store'});
   res.end(body);
  }, delay);
  let m;
  if ((m = url.pathname.match(/^\/img\/(\d+)-(\d+)\.png$/))) return send(200, 'image/png', png(Number(m[1]) * 3 + Number(m[2])), imageDelay);
  if (url.pathname === '/tracker.js') return send(200, 'text/javascript', '/* tracker */', 3000);
  if ((m = url.pathname.match(/^\/novel\/([\w-]+)$/))) return send(200, 'text/html', `<!doctype html><title>Novel</title><main><h1>Test novel</h1></main>`);
  if ((m = url.pathname.match(/^\/novel\/([\w-]+)\/chapter\/(\d+)$/))) {
   const n = Number(m[2]);
   if (locked.includes(n)) return send(402, 'text/html', `<!doctype html><title>Locked</title><main><h1>Chapter locked</h1><p>Unlock this chapter to continue reading.</p></main>`, pageDelay);
   if (n > last) return send(404, 'text/html', `<!doctype html><title>404</title><main><h1>404</h1><p>This page could not be found.</p></main>`, pageDelay);
   const paragraphs = tinyChapters.includes(n) ? `<p>${'a'.repeat(120)}</p>` :
    Array.from({length: 40}, (_, i) => `<p>Chapter ${n}, paragraph ${i + 1}. The quick brown fox jumps over the lazy dog.</p>`).join('');
   const content = `<h2>Chapter ${n}</h2>${paragraphs}<p><img src="/img/${n}-1.png" width="64" height="64" alt=""></p><p><img src="/img/${n}-2.png" width="64" height="64" alt=""></p>`;
   const next = n >= last ? `<div class="next"><span>Next</span> <span>No next chapter</span></div>` : `<a class="next" href="/novel/${m[1]}/chapter/${n + 1}">Next chapter ${n + 1}</a>`;
   if (streaming.includes(n)) {
    const body = `<nav class="site-nav">SITE-NAV-TEXT</nav><!--$?--><template id="B:2"></template><div class="skeleton">Loading</div><!--/$-->
<script>window.requestAnimationFrame=function(){return 0};</script><script>${reactStream}</script>
<div hidden="" id="S:2"><div><main><article class="chapter-content">${content}</article>${next}<section id="comments" class="comments">COMMENTS-TEXT</section></main></div></div><script>$RC("B:2","S:2")</script><footer>FOOTER-TEXT</footer>`;
    return send(200, 'text/html', `<!doctype html><html><head><title>Test Novel With A Chapter 9 Name - Chapter ${n}: The Title Of ${n} (1) - Dreamy Translations</title></head><body>${body}</body></html>`, pageDelay);
   }
   const html = `<!doctype html><html><head><title>Test Novel With A Chapter 9 Name - Chapter ${n}: The Title Of ${n} (1) - Dreamy Translations</title><script async src="https://www.googletagmanager.com/gtag/js?id=x"></script><script async src="/tracker.js"></script></head><body><nav class="site-nav">SITE-NAV-TEXT</nav>${gridLayout.includes(n) ? '<div class="grid">' : contentsLayout.includes(n) ? '<div style="display:contents">' : '<div>'}<main><article class="chapter-content"${hiddenBoxes.includes(n) ? ' style="content-visibility:hidden"' : ''}></article>${next}<section id="comments" class="comments">COMMENTS-TEXT</section></main></div><footer>FOOTER-TEXT</footer>
<script>setTimeout(()=>{document.querySelector('.chapter-content').innerHTML=${JSON.stringify(content)};},${renderDelay});</script></body></html>`;
   return send(200, 'text/html', html, pageDelay);
  }
  if (url.pathname === '/') return send(200, 'text/html', '<!doctype html><title>Home</title><main><h1>Home</h1></main>');
  send(404, 'text/plain', 'not found');
 });
 return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({server, port: server.address().port, visits})));
}

module.exports = {start};
