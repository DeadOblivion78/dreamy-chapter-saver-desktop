'use strict';
// Small in-place updates (boot.js, lib/code-update.js): first the download
// against a local server, then the real app updating, restarting and undoing
// updates that do not work.
//   xvfb-run -a node test/code-update.js
// DREAMY_TEST_APP=<built app> uses a packaged app. For the portable .exe also
// set DREAMY_TEST_ASAR to the app.asar it was made from. DREAMY_TEST_ONLY=<names>
// runs only those scenarios.
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const asar = require('@electron/asar');
const JSZip = require('../vendor/fork/jszip.js');
const {packCode} = require('../scripts/code-package.js');
const {createCodeUpdates} = require('../lib/code-update.js');

const root = path.join(__dirname, '..');
const packaged = process.env.DREAMY_TEST_APP;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamy-code-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let failed = 0;
const check = (name, pass, extra) => {console.log((pass ? 'ok   ' : 'FAIL ') + name + (pass ? '' : ' ' + JSON.stringify(extra, null, 1))); if (!pass) failed++;};

// ---- the downloads page -----------------------------------------------------
// Every scenario has its own, so they can run side by side.
async function downloadsPage() {
 const site = {manifest: null, file: null, status: 200, cut: false, hits: []};
 const server = http.createServer((request, response) => {
  site.hits.push(request.url);
  if (site.status !== 200) {response.writeHead(site.status); response.end(); return;}
  if (request.url === '/latest/download/app-update.json') {response.end(JSON.stringify(site.manifest)); return;}
  if (request.url !== `/download/v${site.manifest.version}/Dreamy-Chapter-Saver-${site.manifest.version}-code.asar.gz`) {response.writeHead(404); response.end(); return;}
  response.writeHead(200, {'content-length': site.file.length});
  if (!site.cut) {response.end(site.file); return;}
  response.write(site.file.subarray(0, site.file.length >> 1), () => setTimeout(() => response.destroy(), 100));
 });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 server.unref();
 site.url = `http://127.0.0.1:${server.address().port}`;
 site.fetchedCode = () => site.hits.some(url => /-code\./.test(url));
 return site;
}

// ---- making versions of the app ---------------------------------------------
let base;
async function prepare() {
 base = path.join(tmp, 'base');
 if (packaged) asar.extractAll(process.env.DREAMY_TEST_ASAR || path.join(path.dirname(packaged), 'resources', 'app.asar'), base);
 else for (const name of ['boot.js', 'main.js', 'preload-panel.js', 'preload-reader.js', 'package.json', 'lib', 'panel', 'vendor', 'styles', 'build']) fs.cpSync(path.join(root, name), path.join(base, name), {recursive: true});
}
let made = 0;
// `edits` maps a file to a function that changes its text.
async function release(site, version, edits = {}) {
 const dir = path.join(tmp, `v${++made}`);
 fs.cpSync(base, dir, {recursive: true});
 const change = (file, edit) => fs.writeFileSync(path.join(dir, file), edit(fs.readFileSync(path.join(dir, file), 'utf8')));
 change('package.json', text => JSON.stringify({...JSON.parse(text), version}));
 for (const [file, edit] of Object.entries(edits)) change(file, edit);
 await asar.createPackage(dir, `${dir}.asar`);
 const manifest = packCode(`${dir}.asar`, `${dir}-out`);
 Object.assign(site, {status: 200, cut: false, hits: [], manifest, file: fs.readFileSync(path.join(`${dir}-out`, `Dreamy-Chapter-Saver-${version}-code.asar.gz`))});
 return manifest;
}

// ---- running it -------------------------------------------------------------
let runs = 0;
const person = () => path.join(tmp, `user-${++runs}`);
const codeDir = user => path.join(user, 'app-code');
const stateOf = user => {try {return JSON.parse(fs.readFileSync(path.join(codeDir(user), 'state.json'), 'utf8'));} catch {return null;}};
// Starts the app and returns its log lines once `lines` have been written (it
// may restart itself in between) and nothing more follows.
async function start(site, user, lines, config = {}, env = {}) {
 const log = path.join(tmp, `log-${++runs}.txt`);
 const child = spawn(packaged || require('electron'), [...(packaged ? [] : ['.']), '--no-sandbox'], {cwd: root, stdio: process.env.VERBOSE ? 'inherit' : 'ignore',
  env: {...process.env, DREAMY_TEST: '1', DREAMY_TEST_PORT: '1', DREAMY_TEST_OUT: path.join(tmp, 'books'), DREAMY_TEST_USERDATA: user, DREAMY_TEST_RELEASES: site.url,
   DREAMY_TEST_UPDATE: JSON.stringify({log, book: path.join(tmp, 'book.epub'), ...config}), ELECTRON_DISABLE_SECURITY_WARNINGS: '1', ...env}});
 let ended = false;
 child.on('exit', () => {ended = true;});
 const read = () => {try {return fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));} catch {return [];}};
 for (let i = 0; i < (packaged ? 1200 : 600) && (read().length < lines || !ended); i++) await sleep(100);
 await sleep(1500);
 return read();
}
const versions = log => log.filter(line => line.event === 'start').map(line => line.version).join();

async function downloads() {
 const site = await downloadsPage();
 const manifest = await release(site, '99.0.0');
 const staged = [];
 const boot = {shell: manifest.shell, isBad: version => version === '98.0.0', newer: (a, b) => parseInt(a) > parseInt(b), stage: (...args) => staged.push(args)};
 const make = (current, more = {}) => createCodeUpdates({boot, current, releases: site.url, fetch, stallMs: 500, ...more});
 const updates = make('1.0.0');
 const problem = promise => promise.then(() => 'none', error => error.message);
 check('newer code is found', (await updates.check()).action === 'code');
 check('the same or an older version is not', (await make('99.0.0').check()).action === 'latest' && (await make('100.0.0').check()).action === 'latest');
 const percents = [];
 await updates.download(manifest, percent => percents.push(percent));
 check('it arrives whole, with progress up to 100', staged.length === 1 && staged[0][1].equals(zlib.gunzipSync(site.file)) && percents.at(-1) === 100);
 site.manifest = {...manifest, shell: '1.2.3-0000'};
 check('a different program around it asks for the installer', (await updates.check()).action === 'installer');
 site.manifest = {...manifest, version: '98.0.0'};
 check('a version that failed here is skipped, unless asked for by hand', (await updates.check(false)).action === 'skipped' && (await updates.check(true)).action === 'code');
 for (const [name, wrong] of [['path in the version', {version: '../../1.0.0'}], ['no hash', {sha512: undefined}], ['huge size', {size: 1e12}]]) {
  site.manifest = {...manifest, ...wrong};
  check(`bad update information is refused: ${name}`, /could not be read/.test(await problem(updates.check())));
 }
 site.status = 404;
 check('no update information', (await updates.check()).action === 'unknown');
 site.status = 503;
 check('a server error is an error', /503/.test(await problem(updates.check())));
 Object.assign(site, {status: 200, manifest, cut: true});
 check('a cut-off download is refused', await problem(updates.download(manifest)) !== 'none');
 site.cut = false;
 check('a wrong hash is refused', /damaged/.test(await problem(updates.download({...manifest, sha512: '0'.repeat(128)}))));
 check('more code than announced is refused', /damaged/.test(await problem(updates.download({...manifest, codeSize: 1000}))));
 const good = site.file;
 site.file = Buffer.from(good); site.file[good.length >> 1] ^= 1;
 check('a changed byte is refused', /damaged/.test(await problem(updates.download(manifest))));
 const hanging = (_url, {signal}) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
 check('a server that never answers does not hang the check', /TIMED_OUT/.test(await problem(make('1.0.0', {fetch: hanging}).check())));
 check('a jump away from https is refused', /secure/.test(await problem(createCodeUpdates({boot, current: '1.0.0', releases: 'https://example.com', fetch: async () => ({ok: true, url: 'http://example.com/x', json: async () => manifest})}).check())));
 check('nothing bad was handed on', staged.length === 1, staged.length);
}

const own = require('../package.json').version;
// A changed worker file, so the book shows whose worker ran.
const worker = {'lib/epub-worker.js': text => text.replace('parentPort.postMessage({value: await EpubTitles.plan(file, titles)});', "parentPort.postMessage({value: {...await EpubTitles.plan(file, titles), bookAfter: 'new worker'}});")};

const scenarios = [
 async function goodThenBadThenGood(site) {
  const user = person();
  await release(site, '99.0.0', worker);
  let log = await start(site, user, 3);
  check('updates, restarts by itself into the new version', versions(log) === `${own},99.0.0` && log[1].status === 'ready' && log[1].small === true, log);
  const last = log.at(-1);
  check('the panel shows the new version', last.shown === 'Desktop version 99.0.0' && last.bundled === own, last);
  check('worker threads run the new code', log[0].book === 'Chapter 7: Seven' && last.book === 'new worker', [log[0].book, last.book]);
  check('the new version is kept', stateOf(user).active.ok === true && stateOf(user).active.version === '99.0.0', stateOf(user));
  site.hits.length = 0;
  log = await start(site, user, 2, {checkAgain: true});
  check('later starts use it, and it is up to date', versions(log) === '99.0.0' && log[1].status === 'latest' && !site.fetchedCode(), log);

  await release(site, '99.0.1', {'main.js': text => `throw Error('broken on purpose');\n${text}`});
  log = await start(site, user, 3, {checkAgain: true});
  check('an update that crashes at once is undone, back to the last good one', versions(log) === '99.0.0,99.0.0' && log.at(-1).failed === '99.0.1' && /99\.0\.1 did not start/.test(log.at(-1).message), log);
  site.hits.length = 0;
  log = await start(site, user, 2, {checkAgain: true, checkFailed: true});
  check('it is not downloaded again by itself', versions(log) === '99.0.0' && log[1].status === 'error' && site.hits.length === 1, [log, site.hits]);
  await release(site, '99.0.2');
  log = await start(site, user, 4, {checkAgain: true, checkFailed: true});
  check('the next good update works and clears the message', versions(log) === '99.0.0,99.0.2' && log[2].failed === null && log[3].status === 'latest', log);
  check('old code files are cleaned up', fs.readdirSync(codeDir(user)).sort().join() === '99.0.2.asar,state.json', fs.readdirSync(codeDir(user)));

  const stored = path.join(codeDir(user), '99.0.2.asar');
  fs.truncateSync(stored, fs.statSync(stored).size - 5000);
  await release(site, '0.0.1');
  log = await start(site, user, 2);
  check('damaged code on disk is not run; the installed version starts', versions(log) === own && log[1].status === 'latest', log);
  fs.writeFileSync(path.join(codeDir(user), 'state.json'), '{"active":');
  log = await start(site, user, 2);
  check('an unreadable state file does not matter', versions(log) === own, log);
 },
 async function hangs(site) {
  await release(site, '99.1.0', {'panel/panel.js': () => "throw Error('panel broken on purpose');"});
  const log = await start(site, person(), 3, {}, {DREAMY_TEST_TRIAL_MS: '6000'});
  check('an update whose window never works is undone', versions(log) === `${own},${own}` && log.at(-1).failed === '99.1.0', log);
 },
 async function keepsDying(site) {
  const user = person();
  await release(site, '99.1.1', {'main.js': text => `process.exit(7);\n${text}`});
  await start(site, user, 2);   // downloads it, restarts into it (first try)
  await start(site, user, 0);
  await start(site, user, 0);
  const log = await start(site, user, 1);
  check('an update that keeps dying is given up after 3 tries', versions(log) === own && log[0].failed === '99.1.1' && stateOf(user).bad.join() === '99.1.1', [log, stateOf(user)]);
 },
 async function notInstalled(site) {
  const user = person();
  await release(site, '99.0.0', worker);
  site.cut = true;
  let log = await start(site, user, 2);
  check('a cut-off download changes nothing', versions(log) === own && log[1].status === 'error' && !(stateOf(user) || {}).active, log);
  await release(site, '99.2.0', {'boot.js': text => `${text}\n// changed`});
  log = await start(site, person(), 2);
  check('a changed boot.js is not installed as a small update', versions(log) === own && /99\.2\.0 needs the full download/.test(log[1].message) && !site.fetchedCode(), log);
 },
 async function whileSaving(site) {
  await release(site, '99.0.0', worker);
  let log = await start(site, person(), 4, {busy: true});
  check('no restart while saving; it follows when that ends', versions(log) === `${own},99.0.0` && log[2].event === 'busy' && log[2].installed === false, log);
  const user = person();
  log = await start(site, user, 3, {busy: true, quitInstead: true});
  check('quitting instead of restarting keeps the update', versions(log) === own, log);
  log = await start(site, user, 1);
  check('and the next start is the new version', versions(log) === '99.0.0', log);
 }
];

async function inTheApp() {
 const zip = new JSZip();
 zip.file('mimetype', 'application/epub+zip', {compression: 'STORE'});
 zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>');
 zip.file('content.opf', '<package><metadata><dc:title>Novel - Chapter 7: Seven - Dreamy Translations</dc:title></metadata><manifest></manifest></package>');
 fs.writeFileSync(path.join(tmp, 'book.epub'), await zip.generateAsync({type: 'nodebuffer'}));
 const only = (process.env.DREAMY_TEST_ONLY || '').split(',').filter(Boolean);
 const waiting = scenarios.filter(run => !only.length || only.includes(run.name));
 if (only.length && waiting.length !== only.length) throw Error('Unknown name in DREAMY_TEST_ONLY.');
 const lane = async () => {for (let run; (run = waiting.shift());) await run(await downloadsPage());};
 await Promise.all([lane(), lane(), lane()]);
}

(async () => {
 await prepare();
 await downloads();
 await inTheApp();
 try {fs.rmSync(tmp, {recursive: true, force: true, maxRetries: 5, retryDelay: 500});} catch {}
 console.log(failed ? `${failed} FAILED` : 'code updates: all passed');
 process.exit(failed ? 1 : 0);
})().catch(error => {console.error(error); process.exit(1);});
