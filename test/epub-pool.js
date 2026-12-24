'use strict';
// The multi-core side of the existing-EPUB tool: order, limits, bad books and
// crashed workers, then a batch through the app itself.
//   xvfb-run -a node test/epub-pool.js
// DREAMY_TEST_APP=<path to the built app> runs that last part on a packaged app.
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('../vendor/fork/jszip.js');
const {createEpubPool, inOrder, workerCount} = require('../lib/epub-pool.js');

let failed = 0;
const check = (name, pass, extra) => {console.log((pass ? 'ok   ' : 'FAIL ') + name + (pass ? '' : ' ' + JSON.stringify(extra))); if (!pass) failed++;};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamy-pool-'));
const all = {fileName: true, heading: true, toc: true, bookTitle: true};

async function makeBook(file, title, padding = 0) {
 const zip = new JSZip();
 zip.file('mimetype', 'application/epub+zip', {compression: 'STORE'});
 zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>');
 zip.file('OEBPS/content.opf', `<package><metadata><dc:title>${title}</dc:title></metadata><manifest><item id="nav" properties="nav" href="toc.xhtml" media-type="application/xhtml+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest></package>`);
 zip.file('OEBPS/toc.xhtml', `<nav><a href="c.xhtml">${title}</a></nav>`);
 zip.file('OEBPS/c.xhtml', `<html><head><title>${title}</title></head><body><h1>${title}</h1><p>${'words '.repeat(200)}</p></body></html>`);
 if (padding) zip.file('OEBPS/image.webp', require('node:crypto').randomBytes(padding));
 fs.mkdirSync(path.dirname(file), {recursive: true});
 fs.writeFileSync(file, await zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE'}));
}
const titleOf = async file => (await (await JSZip.loadAsync(fs.readFileSync(file))).file('OEBPS/content.opf').async('string')).match(/<dc:title>([^<]*)/)[1];

async function poolChecks() {
 check('worker count leaves room: 16 -> 12, 4 -> 3, 1 -> 1, 64 -> 16', [16, 4, 1, 64].map(workerCount).join() === '12,3,1,16');

 // A stand-in worker that can be told to crash, quit or be slow.
 const script = path.join(tmp, 'fake-worker.js');
 fs.writeFileSync(script, `const {parentPort} = require('node:worker_threads');
parentPort.on('message', ({file}) => {
 if (file === 'throw') setImmediate(() => {throw Error('worker blew up');});
 else if (file === 'quit') process.exit(3);
 else if (file !== 'hang') setTimeout(() => parentPort.postMessage({value: file}), file % 5 === 0 ? 40 : 1);
});`);
 const pool = createEpubPool({size: 3, script, idleMs: 150});
 const items = [...Array(12).keys(), 'throw', ...Array(12).keys(), 'quit', 'throw', 'quit', 'throw', 1, 2, 3];
 const seen = [];
 let open = 0, most = 0;
 await inOrder(items, {ahead: 6, budget: Infinity, sizeOf: async () => 1,
  start: item => {most = Math.max(most, ++open); return pool.build(item, all);},
  take: (item, {value, error}) => {open--; seen.push(error ? 'failed' : value);}});
 check('results arrive in order and a crash fails only its own book', JSON.stringify(seen) === JSON.stringify(items.map(item => typeof item === 'string' ? 'failed' : item)), seen);
 check('no more than the allowed number started ahead', most === 6, most);
 check('never more threads than asked for', pool.threads() <= 3 && pool.threads() > 0, pool.threads());
 await sleep(400);
 check('threads end when there is nothing to do', pool.threads() === 0, pool.threads());
 const hanging = [pool.build('hang', all), pool.build(1, all)].map(job => job.catch(error => error.message));
 await sleep(100);
 pool.close();
 check('closing stops a book in progress', (await hanging[0]) === 'Stopped.' && pool.threads() === 0);
 check('nothing starts after closing', await pool.build(1, all).then(() => false, () => true));

 let bytes = 0, mostBytes = 0;
 await inOrder([10, 10, 10, 90, 10, 10], {ahead: 6, budget: 30, sizeOf: async size => size,
  start: async size => {bytes += size; mostBytes = Math.max(mostBytes, bytes);}, take: size => {bytes -= size;}});
 check('memory budget holds, and one oversized book still goes through', mostBytes === 90 && bytes === 0, mostBytes);
 let taken = 0;
 await inOrder([1, 2, 3, 4], {ahead: 2, budget: 9, sizeOf: async () => 1, start: async () => {}, take: () => ++taken < 2});
 check('returning false stops the rest', taken === 2, taken);
}

function runApp(label, config) {
 const result = path.join(tmp, `result-${label}.json`);
 const packaged = process.env.DREAMY_TEST_APP;
 return new Promise(resolve => {
  const child = spawn(packaged || require('electron'), [...(packaged ? [] : ['.']), '--no-sandbox'], {cwd: path.join(__dirname, '..'), stdio: 'ignore',
   env: {...process.env, DREAMY_TEST: '1', DREAMY_TEST_PORT: '1', DREAMY_TEST_OUT: path.join(tmp, 'out-' + label), DREAMY_TEST_USERDATA: path.join(tmp, 'ud-' + label),
    DREAMY_TEST_EPUB: JSON.stringify({titles: all, result, ...config}), ELECTRON_DISABLE_SECURITY_WARNINGS: '1'}});
  const timer = setTimeout(() => child.kill(), 120000);
  child.on('exit', code => {clearTimeout(timer); let report; try {report = JSON.parse(fs.readFileSync(result, 'utf8'));} catch {report = {error: 'no result'};} resolve({...report, code});});
 });
}
const took = (report, stage) => {const at = phase => (report.progress || []).filter(m => m.stage === stage && m.phase === phase).pop()?.at; return at('end') - at('start');};

async function appChecks() {
 // 120 books; the first is by far the biggest so later ones finish before it.
 // Books 10-12 get the same new name, 20 is not a zip, 21 is cut short, 22 is empty.
 const shelf = path.join(tmp, 'Shelf');
 const name = n => `book ${String(n).padStart(3, '0')}.epub`;
 for (let n = 1; n <= 120; n++) {
  const chapter = n === 11 || n === 12 ? 10 : n;
  await makeBook(path.join(shelf, name(n)), `Test Novel ${n} - Chapter ${chapter}: Title - Dreamy Translations`, n === 1 ? 6e6 : 20000);
 }
 fs.writeFileSync(path.join(shelf, name(20)), 'this is not a zip file');
 fs.truncateSync(path.join(shelf, name(21)), 9000);
 fs.writeFileSync(path.join(shelf, name(22)), '');
 const bad = new Set([20, 21, 22]);
 const original = new Map(fs.readdirSync(shelf).map(file => [file, fs.readFileSync(path.join(shelf, file))]));
 const verify = async (label, dir) => {
  const wanted = [];
  for (let n = 1; n <= 120; n++) if (!bad.has(n)) wanted.push(n === 11 ? 'Chapter 10_ Title (1).epub' : n === 12 ? 'Chapter 10_ Title (2).epub' : `Chapter ${n}_ Title.epub`);
  const have = fs.readdirSync(dir).filter(file => file.startsWith('Chapter'));
  check(`${label}: every good book is there under the right name`, have.sort().join() === wanted.sort().join(), have.length);
  let right = 0;
  for (const file of have) if (await titleOf(path.join(dir, file)) === file.replace(/( \(\d\))?\.epub$/, '').replace('_', ':')) right++;
  check(`${label}: every book opens and holds its own title`, right === wanted.length, right);
 };

 const dest = path.join(tmp, 'dest');
 const copy = await runApp('copy', {paths: [shelf], mode: 'copy', dest});
 check('preview counts the good and the bad books', /^117 of 120 EPUBs would change/.test(copy.panelSummary || '') && /3/.test(copy.panelSummary), copy.panelSummary || copy);
 const copies = path.join(dest, 'Shelf');
 await verify('copies', copies);
 // Same names go in list order: book 010 has no number, 011 is (1), 012 is (2).
 const sourceOf = async file => (await (await JSZip.loadAsync(fs.readFileSync(path.join(copies, file)))).file('OEBPS/image.webp').async('nodebuffer')).toString('hex');
 const imageOf = async n => (await (await JSZip.loadAsync(original.get(name(n)))).file('OEBPS/image.webp').async('nodebuffer')).toString('hex');
 check('same-named books are numbered in list order', await sourceOf('Chapter 10_ Title.epub') === await imageOf(10) && await sourceOf('Chapter 10_ Title (1).epub') === await imageOf(11) && await sourceOf('Chapter 10_ Title (2).epub') === await imageOf(12));
 check('originals untouched by saving copies', [...original].every(([file, bytes]) => fs.readFileSync(path.join(shelf, file)).equals(bytes)));
 const ticks = (copy.progress || []).filter(m => m.stage === 'apply' && m.phase === 'tick');
 check('progress only goes up and ends at 120', ticks.length > 0 && ticks.every((m, i) => !i || m.done > ticks[i - 1].done) && ticks[ticks.length - 1].done === 120, ticks.length);
 check('the app closes normally afterwards', copy.code === 0, copy.code);
 console.log('panel said:', copy.panelResult);
 console.log(`app timings: check ${took(copy, 'check')} ms, save ${took(copy, 'apply')} ms`);

 const replaced = await runApp('replace', {paths: [shelf], mode: 'replace'});
 await verify('replaced', shelf);
 const left = fs.readdirSync(shelf).filter(file => !file.startsWith('Chapter')).sort();
 check('bad books stay exactly as they were, no temporary files left', left.join() === [20, 21, 22].map(name).join() && left.every(file => fs.readFileSync(path.join(shelf, file)).equals(original.get(file))), left);
 console.log('panel said:', replaced.panelResult);

 // Closing the window half-way: the app must end by itself.
 const quit = await runApp('quit', {paths: [copies], mode: 'copy', dest: path.join(tmp, 'dest-quit'), titles: {...all}, quitDuringCheck: true});
 check('closing during a batch ends the app cleanly', quit.code === 0, quit.code);
}

(async () => {
 await poolChecks();
 await appChecks();
 fs.rmSync(tmp, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
 console.log(failed ? `${failed} FAILED` : 'all passed');
 process.exit(failed ? 1 : 0);
})();
