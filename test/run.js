'use strict';
// Runs the app against the mock site and reports the result.
//   node test/run.js '{"start":{"mode":"range","first":1,"last":8,"parallel":4}}'
const {spawn, execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mock = require('./mock-site.js');

(async () => {
 const options = JSON.parse(process.argv[2] || '{}');
 const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamy-test-'));
 execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=dreamy-translations.com', '-days', '2',
  '-keyout', path.join(tmp, 'key.pem'), '-out', path.join(tmp, 'cert.pem')], {stdio: 'ignore'});
 const site = await mock.start({key: fs.readFileSync(path.join(tmp, 'key.pem')), cert: fs.readFileSync(path.join(tmp, 'cert.pem')), ...(options.site || {})});
 const out = path.join(tmp, 'out');
 const result = path.join(tmp, 'result.json');
 const config = {url: `https://dreamy-translations.com/novel/test/chapter/${options.from ?? 1}`, result, ...options};
 const electron = require('electron');
 const began = Date.now();
 const child = spawn(electron, ['.', '--no-sandbox'], {
  cwd: path.join(__dirname, '..'), stdio: options.verbose ? 'inherit' : 'ignore',
  env: {...process.env, DREAMY_TEST: '1', DREAMY_TEST_PORT: String(site.port), DREAMY_TEST_OUT: out,
   DREAMY_TEST_USERDATA: path.join(tmp, 'userdata'), ...(options.shots ? {DREAMY_TEST_SHOTS: options.shots} : {}), DREAMY_TEST_RUN: JSON.stringify(config), ...(options.breakCapture ? {DREAMY_TEST_BREAK: '1'} : {}), ELECTRON_DISABLE_SECURITY_WARNINGS: '1'}
 });
 const timer = setTimeout(() => child.kill(), options.timeoutMs || 180000);
 child.on('exit', () => {
  clearTimeout(timer);
  site.server.close();
  let report;
  try {report = JSON.parse(fs.readFileSync(result, 'utf8'));} catch {report = {error: 'no result'};}
  const files = fs.existsSync(out) ? fs.readdirSync(out).sort() : [];
  const run = report.run || {};
  // What the first EPUB's chapter page contains, for the style checks.
  let pageText = '';
  try {if (files[0]) pageText = execFileSync('unzip', ['-p', path.join(out, files[0]), 'OEBPS/pages/*', 'OEBPS/style/*'], {encoding: 'utf8'});} catch {}
  console.log(JSON.stringify({
   status: run.status, message: run.message || report.startError || report.error, saved: run.saved,
   chapters: (run.files || []).map(f => f.chapter), files, seconds: run.finishedAt && run.startedAt ? (run.finishedAt - run.startedAt) / 1000 : null,
   wall: (Date.now() - began) / 1000, slotsLeft: report.slots,
   chapterVisits: site.visits.filter(v => /chapter/.test(v)).length, trackerHits: site.visits.filter(v => v === '/tracker.js').length,
   clutter: ['SITE-NAV-TEXT', 'COMMENTS-TEXT', 'FOOTER-TEXT'].filter(text => pageText.includes(text)).length,
   hasText: pageText.includes('paragraph 1.'), heading: (pageText.match(/<h1>([^<]*)/) || [])[1] || null, toc: (() => {try {return execFileSync('unzip', ['-p', path.join(out, files[0]), 'OEBPS/toc.xhtml'], {encoding: 'utf8'}).match(/<a [^>]*>([^<]*)/)[1];} catch {return null;}})(), bookTitle: (() => {try {return execFileSync('unzip', ['-p', path.join(out, files[0]), 'OEBPS/content.opf'], {encoding: 'utf8'}).match(/<dc:title[^>]*>([^<]*)/)[1];} catch {return null;}})(), styleSheet: pageText.includes('#onetrust-banner-sdk')
  }, null, 1));
  if (options.keep) console.log('output in', out);
 });
})();
