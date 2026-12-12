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
 const folder = path.join(tmp, 'library', 'novel');
 fs.mkdirSync(folder, {recursive: true});
 for (const name of books) fs.copyFileSync(path.join(source, name), path.join(folder, name));
 fs.writeFileSync(path.join(folder, 'notes.txt'), 'not an epub');
 console.log('books made:', books.join(' | '));

 const run = (mode, titles, label) => new Promise(resolve => {
  const out = path.join(tmp, 'out-' + label);
  const result = path.join(tmp, 'result-' + label + '.json');
  const shots = path.join(tmp, 'shots-' + label);
  const child = spawn(require('electron'), ['.', '--no-sandbox'], {cwd: path.join(__dirname, '..'), stdio: 'ignore',
   env: {...process.env, DREAMY_TEST: '1', DREAMY_TEST_PORT: '1', DREAMY_TEST_OUT: out, DREAMY_TEST_USERDATA: path.join(tmp, 'ud-' + label),
    DREAMY_TEST_SHOTS: shots, DREAMY_TEST_EPUB: JSON.stringify({paths: [path.join(tmp, 'library')], mode, titles, result}), ELECTRON_DISABLE_SECURITY_WARNINGS: '1'}});
  const timer = setTimeout(() => child.kill(), 60000);
  child.on('exit', () => {clearTimeout(timer); let report; try {report = JSON.parse(fs.readFileSync(result, 'utf8'));} catch {report = {error: 'no result'};} resolve({report, out, shots});});
 });

 let failed = 0;
 const check = (name, pass, extra) => {console.log((pass ? 'ok   ' : 'FAIL ') + name + (pass ? '' : ' ' + (extra || ''))); if (!pass) failed++;};
 const all = {fileName: true, heading: true, toc: true, bookTitle: true};

 // 2. Copies in a new folder; the originals stay as they are.
 const before = listing(folder).join();
 const copy = await run('copy', all, 'copy');
 const made2 = path.join(copy.out, 'Shortened titles');
 check('found the three books and ignored other files', copy.report.collected && copy.report.collected.count === 3, JSON.stringify(copy.report.collected || copy.report.error));
 check('preview says three will change', copy.report.preview && copy.report.preview.willChange === 3, JSON.stringify(copy.report.preview));
 check('three copies written', listing(made2).length === 3, JSON.stringify(copy.report));
 check('copies are named "Chapter N_ …"', listing(made2).every(name => /^Chapter \d+_ /.test(name)), listing(made2).join());
 check('originals untouched', listing(folder).join() === before);
 if (listing(made2)[0]) {
  const file = path.join(made2, listing(made2)[0]);
  check('book title shortened', /<dc:title[^>]*>Chapter \d+: /.test(unzip(file, 'OEBPS/content.opf')));
  check('mimetype is the first entry', execFileSync('unzip', ['-Z1', file], {encoding: 'utf8'}).split('\n')[0] === 'mimetype');
 }
 check('panel screenshots taken', fs.existsSync(path.join(copy.shots, 'epub-1-panel.png')));
 console.log('panel said:', copy.report.panelSummary, '|', copy.report.panelResult);
 console.log('screenshots:', copy.shots);

 // 3. Only the heading and the contents list.
 const some = await run('copy', {fileName: false, heading: true, toc: true, bookTitle: false}, 'some');
 const someDir = path.join(some.out, 'Shortened titles');
 check('file names kept when that switch is off', listing(someDir).every(name => !/^Chapter \d+_ /.test(name)) && listing(someDir).length === 3, listing(someDir).join());

 // 4. Replacing the originals.
 const replaced = await run('replace', all, 'replace');
 check('originals replaced and renamed', listing(folder).filter(n => /^Chapter \d+_ /.test(n)).length === 3 && listing(folder).length === 4, listing(folder).join() + ' ' + JSON.stringify(replaced.report));
 // 5. Running it again changes nothing.
 const again = await run('copy', all, 'again');
 check('already-short books are left alone', again.report.preview && again.report.preview.willChange === 0 && listing(path.join(again.out, 'Shortened titles')).length === 0, JSON.stringify(again.report.preview || again.report.error));
 console.log(failed ? `${failed} FAILED` : 'all passed');
 process.exit(failed ? 1 : 0);
})();
