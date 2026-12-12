'use strict';
// Shortening titles in EPUBs that already exist: makes books with the full
// titles through the app, then runs the tool on a folder of them.
//   xvfb-run -a node test/epub.js
const {spawn, execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const listing = dir => fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
const unzip = (file, entry) => execFileSync('unzip', ['-p', file, entry], {encoding: 'utf8'});

(async () => {
 // 1. Books with every title place left in full.
 const made = execFileSync(process.execPath, [path.join(__dirname, 'run.js'), JSON.stringify({
  start: {mode: 'range', first: 1, last: 3, parallel: 3, loadDelay: 0, saveDelay: 0},
  titles: {fileName: false, heading: false, toc: false, bookTitle: false}, keep: true})], {encoding: 'utf8'});
 const source = made.match(/output in (.+)/)[1].trim();
 const books = listing(source).filter(name => name.endsWith('.epub'));
 const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamy-epub-'));
 // Two folders (one with a subfolder) plus a second folder that has the same name as the first.
 const a1 = path.join(tmp, 'library', 'Novel A'), b1 = path.join(tmp, 'other', 'Novel B'), a2 = path.join(tmp, 'elsewhere', 'Novel A');
 const place = (dir, name) => {fs.mkdirSync(dir, {recursive: true}); fs.copyFileSync(path.join(source, name), path.join(dir, name));};
 place(a1, books[0]); place(a1, books[1]); place(path.join(b1, 'Vol 1'), books[2]); place(a2, books[0]);
 fs.writeFileSync(path.join(a1, 'notes.txt'), 'not an epub');
 const folders = [a1, b1, a2];
 const everything = () => folders.flatMap(dir => fs.readdirSync(dir, {recursive: true}).map(name => path.join(dir, name)).filter(f => fs.statSync(f).isFile())).sort().join('\n');
 console.log('books made:', books.join(' | '));

 const run = (mode, titles, label, dest, slowMs) => new Promise(resolve => {
  const out = path.join(tmp, 'out-' + label);
  const result = path.join(tmp, 'result-' + label + '.json');
  const shots = path.join(tmp, 'shots-' + label);
  const child = spawn(require('electron'), ['.', '--no-sandbox'], {cwd: path.join(__dirname, '..'), stdio: 'ignore',
   env: {...process.env, DREAMY_TEST: '1', DREAMY_TEST_PORT: '1', DREAMY_TEST_OUT: out, DREAMY_TEST_USERDATA: path.join(tmp, 'ud-' + label),
    DREAMY_TEST_SHOTS: shots, DREAMY_TEST_EPUB: JSON.stringify({paths: folders, mode, titles, result, dest, slowMs}), ELECTRON_DISABLE_SECURITY_WARNINGS: '1'}});
  const timer = setTimeout(() => child.kill(), 60000);
  child.on('exit', () => {clearTimeout(timer); let report; try {report = JSON.parse(fs.readFileSync(result, 'utf8'));} catch {report = {error: 'no result'};} resolve({report, out, shots});});
 });

 let failed = 0;
 const check = (name, pass, extra) => {console.log((pass ? 'ok   ' : 'FAIL ') + name + (pass ? '' : ' ' + (extra || ''))); if (!pass) failed++;};
 const all = {fileName: true, heading: true, toc: true, bookTitle: true};

 // 2. Copies in a chosen destination; the originals stay as they are, folder names are mirrored.
 const before = everything();
 const dest = path.join(tmp, 'dest');
 const copy = await run('copy', all, 'copy', dest);
 const epubsIn = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.epub')) : [];
 check('three folders added as sources', copy.report.collected && copy.report.collected.sources.length === 3, JSON.stringify(copy.report.collected || copy.report.error));
 check('all four books found, notes.txt ignored', copy.report.collected && copy.report.collected.count === 4, JSON.stringify(copy.report.collected));
 check('preview says four will change', /^4 of 4 EPUBs would change/.test(copy.report.panelSummary || ''), copy.report.panelSummary);
 check('Novel A copies in dest/Novel A', epubsIn(path.join(dest, 'Novel A')).length === 2, listing(dest).join());
 check('subfolder kept: dest/Novel B/Vol 1', epubsIn(path.join(dest, 'Novel B', 'Vol 1')).length === 1, listing(dest).join());
 check('same-named source folder gets its own folder', epubsIn(path.join(dest, 'Novel A (2)')).length === 1, listing(dest).join());
 check('copies are named "Chapter N_ …"', epubsIn(path.join(dest, 'Novel A')).every(name => /^Chapter \d+_ /.test(name)));
 check('originals untouched', everything() === before);
 const first = path.join(dest, 'Novel A', epubsIn(path.join(dest, 'Novel A'))[0] || 'missing');
 if (fs.existsSync(first)) {
  check('book title shortened', /<dc:title[^>]*>Chapter \d+: /.test(unzip(first, 'OEBPS/content.opf')));
  check('mimetype is the first entry', execFileSync('unzip', ['-Z1', first], {encoding: 'utf8'}).split('\n')[0] === 'mimetype');
 }
 check('panel screenshots taken', fs.existsSync(path.join(copy.shots, 'epub-1-panel.png')));
 console.log('panel said:', copy.report.panelSummary, '|', copy.report.panelResult);
 console.log('screenshots:', copy.shots);

 const stage = (report, name, phase) => (report.progress || []).filter(m => m.stage === name && m.phase === phase);
 const ticks = stage(copy.report, 'apply', 'tick');
 check('scan progress: start, finds counted, end with 4', stage(copy.report, 'scan', 'start').length >= 1 && stage(copy.report, 'scan', 'end').pop()?.found === 4 && stage(copy.report, 'scan', 'tick').every(m => m.found <= 4));
 check('check progress reaches 4 of 4', stage(copy.report, 'check', 'end').pop()?.done === 4 && stage(copy.report, 'check', 'start').pop()?.total === 4);
 check('apply progress counts up to 4 of 4 with file names', ticks.length >= 1 && ticks[ticks.length - 1].done === 4 && ticks.every(m => m.total === 4 && m.current && m.done >= 1 && m.done <= 4) && stage(copy.report, 'apply', 'end').pop()?.done === 4, JSON.stringify(ticks));
 const slow = await run('copy', all, 'slow', path.join(tmp, 'dest3'), 700);
 console.log('scan screenshot:', path.join(slow.shots, 'epub-scanning-panel.png'));
 console.log('mid-apply screenshot:', path.join(slow.shots, 'epub-mid-panel.png'));

 // 3. Only the heading and the contents list; no destination chosen, so the default one is used.
 const some = await run('copy', {fileName: false, heading: true, toc: true, bookTitle: false}, 'some');
 const someDir = path.join(some.out, 'Shortened titles', 'Novel A');
 check('file names kept when that switch is off', epubsIn(someDir).length === 2 && epubsIn(someDir).every(name => !/^Chapter \d+_ /.test(name)), listing(path.join(some.out, 'Shortened titles')).join());

 // 4. Replacing the originals.
 const replaced = await run('replace', all, 'replace');
 const nowA = epubsIn(a1);
 check('originals replaced and renamed', nowA.length === 2 && nowA.every(n => /^Chapter \d+_ /.test(n)) && epubsIn(path.join(b1, 'Vol 1')).every(n => /^Chapter \d+_ /.test(n)), nowA.join() + ' ' + JSON.stringify(replaced.report));
 // 5. Running it again changes nothing.
 const again = await run('copy', all, 'again', path.join(tmp, 'dest2'));
 check('already-short books are left alone', /^0 of 4/.test(again.report.panelSummary || '') && !fs.existsSync(path.join(tmp, 'dest2')), again.report.panelSummary);
 console.log(failed ? `${failed} FAILED` : 'all passed');
 process.exit(failed ? 1 : 0);
})();
