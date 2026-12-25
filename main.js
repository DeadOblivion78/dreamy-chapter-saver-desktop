'use strict';
const {app, BaseWindow, WebContentsView, ipcMain, session, dialog, shell, Menu, net} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {randomUUID} = require('node:crypto');

// Starts and updates this code, see boot.js. The installed program can be older
// than the code that runs in it, so app.getVersion() is not the app's version.
const boot = globalThis.dreamyBoot;
const VERSION = require('./package.json').version;

const SITE = 'https://dreamy-translations.com';
const PARTITION = 'persist:dreamy';
const PANEL_WIDTH = 400;
const TEST = process.env.DREAMY_TEST === '1';

// Test mode points the site's name at a local mock server. It is only ever
// switched on by environment variables, never by anything in the app.
if (TEST) {
 app.commandLine.appendSwitch('host-resolver-rules', `MAP dreamy-translations.com 127.0.0.1:${process.env.DREAMY_TEST_PORT}`);
 app.commandLine.appendSwitch('ignore-certificate-errors');
 app.commandLine.appendSwitch('no-sandbox');
 app.commandLine.appendSwitch('no-proxy-server');
}
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const DreamySelection = require('./lib/selection.js');
const DreamyAvailability = require('./lib/availability.js');
const {createRunner, describeDroppedImages} = require('./lib/runner.js');
const Styles = require('./lib/styles.js');
const EpubTitles = require('./lib/epub-titles.js');
const {createEpubPool, inOrder} = require('./lib/epub-pool.js');
const {createUpdateManager, RELEASES} = require('./lib/updater.js');
const {createCodeUpdates} = require('./lib/code-update.js');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let win, panel, ses;
let primary = null, foreground = null;
const slots = new Set();
let lastRun = null;
// Exports in progress, by the id of the page doing them.
const jobs = new Map();
// Pages taking part in the current run. Ads and trackers are not loaded in them.
let runPageIds = new Set();
let skipExtras = true;
// Advertising, analytics and tracking hosts. Chapter pages work without them,
// and they are often what keeps a page from finishing loading.
const EXTRA_HOSTS = /(^|\.)(googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net|googlesyndication\.com|googleadservices\.com|adservice\.google\.com|adtrafficquality\.google|facebook\.net|hotjar\.com|clarity\.ms|scorecardresearch\.com|quantserve\.com|quantcount\.com|adnxs\.com|amazon-adsystem\.com|taboola\.com|outbrain\.com|criteo\.com|criteo\.net|pubmatic\.com|rubiconproject\.com|openx\.net|casalemedia\.com|33across\.com|sharethrough\.com|ezoic\.net|ezojs\.com|mediavine\.com|adsafeprotected\.com|moatads\.com|onesignal\.com|pushengage\.com|tiktok\.com|snapchat\.com|bat\.bing\.com|yandex\.ru|mc\.yandex\.com|cloudflareinsights\.com|plausible\.io|umami\.is|mixpanel\.com|segment\.io|segment\.com|amplitude\.com|newrelic\.com|nr-data\.net|popads\.net|propellerads\.com|adsterra\.com|exoclick\.com|juicyads\.com|a-ads\.com)$/i;
function isExtra(details) {
 if (!skipExtras || !runPageIds.has(details.webContentsId)) return false;
 if (details.resourceType === 'media') return true;
 if (details.resourceType === 'mainFrame') return false;
 try {return EXTRA_HOSTS.test(new URL(details.url).hostname);} catch {return false;}
}
let settings = {};

// ---- settings ---------------------------------------------------------------
const TITLE_PLACES = ['fileName', 'heading', 'toc', 'bookTitle'];
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
 try {settings = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));} catch {settings = {};}
 try {
  settings.styleLibrary = settings.styleLibrary ? Styles.normalize(settings.styleLibrary) : Styles.defaultLibrary();
 } catch (error) {
  console.error(error);
  settings.styleLibrary = {version: 2, entries: []};
 }
 settings.includeStyle = settings.includeStyle === true;
 // Reader mode is on by default, as in your Save as eBook: on Dreamy pages the
 // full-page capture can lose the chapter text, Readability does not. Switched
 // on once for settings saved by earlier versions, which defaulted it off.
 if (settings.readerModeDefaultOn !== true) {
  settings.readerMode = true;
  settings.readerModeDefaultOn = true;
 }
 settings.readerMode = settings.readerMode === true;
 settings.stopOnEmpty = settings.stopOnEmpty !== false;
 settings.autoUpdate = settings.autoUpdate !== false;
 // Where the short "Chapter N: ..." title is used. 2.2.0 had one switch.
 const allShort = settings.shortTitles !== false;
 const titles = settings.titles && typeof settings.titles === 'object' ? settings.titles : {};
 settings.titles = Object.fromEntries(TITLE_PLACES.map(place => [place, typeof titles[place] === 'boolean' ? titles[place] : allShort]));
 delete settings.shortTitles;
 if (typeof settings.outDir !== 'string' || !settings.outDir) {
  settings.outDir = path.join(app.getPath('downloads'), 'Dreamy Chapters');
 }
 if (process.env.DREAMY_TEST_OUT) settings.outDir = process.env.DREAMY_TEST_OUT;
}
function saveSettings() {
 try {
  fs.mkdirSync(path.dirname(settingsFile()), {recursive: true});
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 1));
 } catch (error) {console.error(error);}
}

// ---- scripts that run inside the chapter page ------------------------------
let scriptBundle = null;
function bundle() {
 if (scriptBundle) return scriptBundle;
 const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
 const files = [
  'lib/title.js', 'vendor/fork/dreamy-cleanup.js', 'vendor/fork/dreamy-capture.js', 'vendor/fork/dreamy-webp.js',
  'vendor/fork/jszip.js', 'vendor/fork/readability.js', 'vendor/fork/utils.js',
  'vendor/fork/cssSanitizer.js', 'vendor/fork/sanitizeHtml.js', 'vendor/fork/extractHtml.js',
  'vendor/fork/saveEbook.js', 'vendor/companion/assets.js', 'vendor/companion/chapter-jumps.js',
  'lib/page-glue.js'
 ];
 // One script, so top-level declarations are shared the way they are between
 // an extension's content scripts.
 scriptBundle = files.map(file => `${read(file)}\n;\n//# sourceURL=dreamy://${file}\n`).join('\n');
 return scriptBundle;
}

// ---- pages ------------------------------------------------------------------
function readerPreferences() {
 return {
  partition: PARTITION,
  preload: path.join(__dirname, 'preload-reader.js'),
  contextIsolation: true, sandbox: true, nodeIntegration: false,
  backgroundThrottling: false, spellcheck: false
 };
}

function bounds() {
 const {width, height} = win.getContentBounds();
 return {x: PANEL_WIDTH, y: 0, width: Math.max(200, width - PANEL_WIDTH), height};
}

function layout() {
 if (!win || win.isDestroyed()) return;
 const {height} = win.getContentBounds();
 panel.setBounds({x: 0, y: 0, width: PANEL_WIDTH, height});
 for (const slot of slots) slot.view.setBounds(bounds());
}

function isSiteUrl(url) {
 try {return new URL(url).origin === SITE;} catch {return false;}
}

function createSlot() {
 const view = new WebContentsView({webPreferences: readerPreferences()});
 const wc = view.webContents;
 const slot = {id: randomUUID(), view, wc, url: '', busy: false, helloWaiters: []};
 slots.add(slot);
 win.contentView.addChildView(view, 0);
 view.setBounds(bounds());
 wc.setUserAgent(wc.getUserAgent().replace(/ Electron\/\S+/, '').replace(/ dreamy-chapter-saver\/\S+/i, ''));

 // Same-site links stay in this page. Anything else opens in a normal window
 // (sign-in pop-ups need the shared session) or the system browser.
 wc.setWindowOpenHandler(({url}) => {
  if (isSiteUrl(url)) {
   wc.loadURL(url);
   return {action: 'deny'};
  }
  if (/^https?:/i.test(url)) return {action: 'allow', overrideBrowserWindowOptions: {width: 520, height: 720, webPreferences: {partition: PARTITION, sandbox: true, contextIsolation: true}}};
  return {action: 'deny'};
 });
 const nav = (_event, url, ...rest) => {
  slot.url = url;
  runner.pageNavigated(slot, url);
  if (slot === foreground) sendReader();
 };
 // A file dropped on the page would otherwise open in it.
 wc.on('will-navigate', (event, url) => {if (/^file:/i.test(url)) event.preventDefault();});
 wc.on('did-navigate', nav);
 wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {if (isMainFrame !== false) nav(_event, url);});
 wc.on('page-title-updated', () => {if (slot === foreground) sendReader();});
 wc.on('did-start-navigation', (event, ...legacy) => {
  const details = event && typeof event.isMainFrame === 'boolean' ? event : {isMainFrame: legacy[2], isSameDocument: legacy[1]};
  if (details.isMainFrame && !details.isSameDocument) failPending(wc.id, 'Stopped because a chapter page was navigated or reloaded.');
 });
 wc.on('render-process-gone', () => failPending(wc.id, 'The chapter page crashed.'));
 wc.on('destroyed', () => {failPending(wc.id, 'The chapter page was closed.'); slots.delete(slot);});
 return slot;
}

function disposeSlot(slot) {
 if (!slots.has(slot)) return;
 slots.delete(slot);
 try {win.contentView.removeChildView(slot.view);} catch {}
 failPending(slot.wc.id, 'The chapter page was closed.');
 if (!slot.wc.isDestroyed()) slot.wc.close();
}

function front(slot) {
 if (!slots.has(slot)) return;
 foreground = slot;
 win.contentView.addChildView(slot.view);
 slot.view.setBounds(bounds());
 sendReader();
}

function sendReader() {
 if (!foreground || foreground.wc.isDestroyed() || !panel || panel.webContents.isDestroyed()) return;
 const title = foreground.wc.getTitle();
 const url = foreground.wc.getURL();
 if (win && title) win.setTitle(`${title} — Dreamy Chapter Saver`);
 panel.webContents.send('app:reader', {url, title, canGoBack: foreground.wc.navigationHistory.canGoBack(), canGoForward: foreground.wc.navigationHistory.canGoForward()});
}

// Loads a page and waits until the app's code inside it is answering.
// It does not wait for the whole page (ads, fonts, analytics) to finish: the
// readiness checks decide when the chapter itself is complete.
async function load(slot, url, options = {}) {
 slot.url = url;
 slot.helloWaiters.splice(0);
 const hello = new Promise(resolve => slot.helloWaiters.push(resolve));
 const loading = slot.wc.loadURL(url).then(() => 'loaded', error => {
  if (error && error.code === 'ERR_ABORTED') throw Error('The page was interrupted while loading.');
  throw Error(`Could not load ${url} (${error && error.message || error}).`);
 });
 if (options.quiet) {
  await loading;
  return;
 }
 loading.catch(() => {});
 const arrived = await Promise.race([hello, loading, sleep(30000).then(() => null)]);
 if (arrived === 'loaded') {
  // Loaded without the app's code answering yet: give it a moment.
  if (await Promise.race([hello, sleep(5000).then(() => null)])) return;
 }
 if (!arrived || arrived === 'loaded') {
  throw Error('The chapter page did not load as expected. It may need a sign-in or a check from the site; finish it in the window, then start again.');
 }
}

// Finishes the move of streamed page content into place, for a page that is not
// being painted. React's own function does the move ($RV, with its queue $RB);
// this only calls it, from the page's main world.
const REVEAL = `(() => {try {
 if (Array.isArray(window.$RB) && window.$RB.length && typeof window.$RV === 'function') {window.$RV(window.$RB); return 'revealed';}
 return 'nothing pending';
} catch (error) {return 'failed: ' + error;}})()`;
async function reveal(slot) {
 if (slot.wc.isDestroyed()) return 'gone';
 try {return await slot.wc.executeJavaScript(REVEAL, false);} catch (error) {return 'failed: ' + error.message;}
}

// ---- talking to the pages ---------------------------------------------------
const pending = new Map();
let rpcSeq = 0;
function rpc(slot, method, args = [], timeoutMs = 30000) {
 return new Promise((resolve, reject) => {
  if (slot.wc.isDestroyed()) return reject(Error('The chapter page was closed.'));
  const id = ++rpcSeq;
  const entry = {resolve, reject, wcId: slot.wc.id, timer: null};
  if (timeoutMs > 0) {
   entry.timer = setTimeout(() => {pending.delete(id); reject(Error('The chapter page did not respond.'));}, timeoutMs);
  }
  pending.set(id, entry);
  slot.wc.send('rpc', {id, method, args});
 });
}
function failPending(wcId, message) {
 for (const [id, entry] of pending) {
  if (entry.wcId !== wcId) continue;
  clearTimeout(entry.timer);
  pending.delete(id);
  entry.reject(Error(message));
 }
}
const slotOf = sender => [...slots].find(slot => slot.wc === sender);
function fromReader(event) {
 const slot = slotOf(event.sender);
 return slot && event.senderFrame === event.sender.mainFrame && isSiteUrl(event.senderFrame.url) ? slot : null;
}
ipcMain.on('rpc-reply', (event, message) => {
 const entry = pending.get(message && message.id);
 if (!entry || entry.wcId !== event.sender.id || !fromReader(event)) return;
 pending.delete(message.id);
 clearTimeout(entry.timer);
 if (message.error) entry.reject(Error(message.error)); else entry.resolve(message.result);
});
ipcMain.on('reader-hello', event => {
 const slot = fromReader(event);
 if (!slot) return;
 for (const resolve of slot.helloWaiters.splice(0)) resolve(true);
});
ipcMain.on('reader-scripts', event => {
 event.returnValue = fromReader(event) ? bundle() : '';
});
ipcMain.on('app-version', event => {event.returnValue = VERSION;});
ipcMain.on('reader-escape', event => {if (fromReader(event)) runner.stop();});
ipcMain.on('reader-error', (event, text) => {if (fromReader(event)) console.error('Page script error:', text);});
const jobFor = (event, message) => {
 const job = jobs.get(event.sender.id);
 return job && fromReader(event) && message && message.jobId === job.jobId ? job : null;
};
ipcMain.on('reader-heartbeat', (event, message) => {
 const job = jobFor(event, message);
 if (job) job.lastBeat = Date.now();
});
ipcMain.on('reader-done', (event, message) => {
 const job = jobFor(event, message);
 if (job) job.resolveDone(message);
});

// ---- saving the file --------------------------------------------------------
function safeName(name) {
 const cleaned = path.basename(String(name || 'chapter.epub')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 180);
 return cleaned || 'chapter.epub';
}
// Names handed out but not yet on disk: two chapters can finish at once.
const reservedPaths = new Set();
function uniquePath(dir, name) {
 const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
 let candidate = path.join(dir, name);
 for (let n = 1; fs.existsSync(candidate) || reservedPaths.has(candidate); n++) candidate = path.join(dir, `${base} (${n})${ext}`);
 return candidate;
}
function watchDownloads() {
 ses.on('will-download', (_event, item, wc) => {
  const job = wc && jobs.get(wc.id);
  // Anything the user downloads from the site by hand keeps its normal prompt.
  if (!job || job.wc !== wc || job.downloadStarted || !/\.epub$/i.test(item.getFilename())) return;
  job.downloadStarted = true;
  fs.mkdirSync(settings.outDir, {recursive: true});
  const target = uniquePath(settings.outDir, safeName(item.getFilename()));
  reservedPaths.add(target);
  item.setSavePath(target);
  item.once('done', (_e, state) => {
   reservedPaths.delete(target);
   job.resolveDownload({path: target, state});
  });
 });
}

// A bug report for a chapter whose text the capture lost: the page's markup
// and how the boxes around the chapter are displayed. Written next to the
// EPUB files, in a "_reports" folder.
let reportOfRun = {id: null, file: null};
async function writeDiagnostic(slot, chapter, extra) {
 // One report per run is enough to find the cause; the rest point to it.
 const runId = runner.current()?.id || null;
 if (runId && reportOfRun.id === runId && reportOfRun.file) return reportOfRun.file;
 const info = await rpc(slot, 'diagnose', [], 15000);
 const dir = path.join(settings.outDir, '_reports');
 fs.mkdirSync(dir, {recursive: true});
 const file = path.join(dir, `chapter-${chapter}-${Date.now()}.json`);
 fs.writeFileSync(file, JSON.stringify({app: VERSION, program: `${boot.bundled} / Electron ${process.versions.electron}`, platform: process.platform, chapter, settings: {readerMode: settings.readerMode, includeStyle: settings.includeStyle}, ...extra, ...info}, null, 1));
 if (runId) reportOfRun = {id: runId, file};
 return file;
}

async function exportChapter(slot, {chapter, webp}) {
 const jobId = randomUUID();
 const job = {jobId, wc: slot.wc, lastBeat: Date.now(), downloadStarted: false};
 job.done = new Promise(resolve => {job.resolveDone = resolve;});
 job.download = new Promise(resolve => {job.resolveDownload = resolve;});
 jobs.set(slot.wc.id, job);
 const insertedCss = [];
 let watchdog;
 const stalled = new Promise((_, reject) => {
  watchdog = setInterval(() => {
   if (Date.now() - job.lastBeat > 30000) reject(Error('The capture stopped responding.'));
  }, 1000);
 });
 stalled.catch(() => {});
 const work = (async () => {
  // As Save as eBook does: the selected styles go on the page first, so what
  // they hide is left out of the capture, and their css becomes the chapter's
  // stylesheet (unless the page's own colours and fonts are kept).
  // A style that hides the chapter text itself (or the box around it) is left
  // off for this chapter: a broad rule such as "div.grid" can match the
  // site's chapter layout, and would otherwise save an empty chapter.
  const styles = Styles.select(slot.wc.getURL(), settings.styleLibrary);
  const applied = [];
  const skippedStyles = [];
  const textLength = async () => (await rpc(slot, 'chapterText', [], 15000))?.length || 0;
  const totalText = async () => (await rpc(slot, 'chapterText', [], 15000))?.total || 0;
  const before = styles.length ? await textLength() : 0;
  const hidesChapter = async () => before > 0 && await textLength() < before * 0.5;
  for (const style of styles) {
   let key;
   try {key = await slot.wc.insertCSS(style.css);} catch {continue;}
   if (!(await hidesChapter())) {
    insertedCss.push(key);
    applied.push({css: style.css});
    continue;
   }
   // Keep every rule of the style except the ones that hide the chapter.
   await slot.wc.removeInsertedCSS(key).catch(() => {});
   const kept = [];
   for (const rule of Styles.splitRules(style.css)) {
    let ruleKey;
    try {ruleKey = await slot.wc.insertCSS(rule);} catch {continue;}
    if (await hidesChapter()) {
     await slot.wc.removeInsertedCSS(ruleKey).catch(() => {});
     skippedStyles.push(`${style.title || 'Untitled style'}: ${rule.slice(0, rule.indexOf('{') > 0 ? rule.indexOf('{') : 80).trim()}`);
    } else {
     insertedCss.push(ruleKey);
     kept.push(rule);
    }
   }
   if (kept.length) applied.push({css: kept.join('\n')});
  }
  job.skippedStyles = skippedStyles;
  const extract = options => rpc(slot, 'extract', [{jobId, webp, includeStyle: settings.includeStyle, appliedStyles: applied, ...options}], 0);
  const take = async options => {
   const result = await extract(options);
   job.lastBeat = Date.now();
   if (!result || result.dreamyLocalCapture !== true) throw Error('This page could not be read for exporting.');
   // Test hook: pretend the ordinary capture lost the text.
   if (TEST && process.env.DREAMY_TEST_BREAK === '1' && !options.articleOnly) result.textLength = 0;
   return result;
  };
  // The saved copy must hold the chapter's text. The text on the page is
  // measured from the chapter box itself (drawn or not). If the capture holds
  // under half of it, capture again: after a moment, with Reader mode, and
  // finally from the chapter box alone with no visibility pruning. Only if
  // that fails is the chapter not saved.
  // The chapter must be on screen, not parked in a hidden box.
  for (let i = 0; i < 40; i++) {
   const state = await rpc(slot, 'chapterText', [], 15000);
   if (state?.rendered) break;
   await reveal(slot);
   await sleep(250);
   job.lastBeat = Date.now();
  }
  let onPage = await totalText();
  const short = result => onPage >= 80 && Number.isSafeInteger(result?.textLength) && result.textLength < onPage * 0.5;
  let capture = await take({readerMode: settings.readerMode});
  if (!capture.hasContent && onPage <= 200) throw Error(`Chapter ${chapter} had no readable content. Nothing was saved.`);
  const attempts = [];
  let fallback = null;
  const ladder = [
   ['again after a moment', {readerMode: settings.readerMode}, 1000],
   ['Reader mode', {readerMode: true}, 0],
   ['chapter box only', {articleOnly: true}, 0]
  ];
  for (const [label, options, wait] of ladder) {
   if (!short(capture)) break;
   attempts.push(`${settings.readerMode ? 'reader' : 'full page'}${attempts.length ? ` (${attempts.length + 1})` : ''}: ${capture.textLength}/${onPage}`);
   if (!fallback) fallback = {first: label, report: await writeDiagnostic(slot, chapter, {attempts: [...attempts], capture: {textLength: capture.textLength}, onPage, skippedStyles}).catch(() => null)};
   if (wait) await sleep(wait);
   onPage = await totalText();
   const retry = await take(options);
   if (retry.hasContent || retry.textLength > 0) {
    capture = retry;
    fallback.used = label;
   }
  }
  if (short(capture)) {
   throw Error(`Chapter ${chapter}: the saved copy would hold only ${capture.textLength} of about ${onPage} characters of chapter text, so it was not saved.${fallback?.report ? ` A report for fixing this was written to ${fallback.report}. Please send it.` : ''}`);
  }
  if (fallback) {
   job.notes = [`Chapter ${chapter}: the first capture lost its text; saved using “${fallback.used}”${fallback.report ? `. Report: ${fallback.report}` : ''}`];
  }
  const dropped = describeDroppedImages(capture.droppedImages);
  if (dropped) throw Error(`${dropped} The run stopped without exporting or advancing. Check the images and try again.`);
  const built = await rpc(slot, 'build', [{jobId, titles: settings.titles}], 30000);
  if (!built || built.ok !== true) throw Error('The captured chapter could not be passed to the EPUB builder. Refresh the chapter and try again.');
  const done = await job.done;
  if (done.error) throw Error(done.error);
  const outcome = await Promise.race([job.download, sleep(60000).then(() => null)]);
  if (!outcome) throw Error('The EPUB was built but Electron never started saving it.');
  if (outcome.state !== 'completed') throw Error(`The file could not be saved (${outcome.state}).`);
  const info = done.file || {};
  // Last check: the finished book must hold real text.
  // Nothing under 30 words is kept as a finished chapter (unless that check is
  // switched off), and nothing that holds far fewer words than its page.
  const tooFew = Number.isSafeInteger(info.wordCount) &&
   ((settings.stopOnEmpty && info.wordCount < 30) || (onPage >= 80 && info.wordCount * 6 < onPage * 0.3));
  if (tooFew) {
   try {fs.unlinkSync(outcome.path);} catch {}
   const report = await writeDiagnostic(slot, chapter, {attempts: ['built book'], onPage, wordCount: info.wordCount}).catch(() => null);
   throw Error(`Chapter ${chapter}: the finished book held only ${info.wordCount} words, so it was removed and the run stopped. (If the chapter really is that short, turn off “Stop if a chapter has under 30 words” under Page styles.)${report ? ` A report was written to ${report}. Please send it.` : ''}`);
  }
  let size;
  try {size = fs.statSync(outcome.path).size;} catch {throw Error('The saved file is missing.');}
  if (Number.isSafeInteger(info.sizeBytes) && info.sizeBytes !== size) {
   throw Error(`The saved file is ${size} bytes but ${info.sizeBytes} were built. It may be incomplete.`);
  }
  return {...info, sizeBytes: Number.isSafeInteger(info.sizeBytes) ? info.sizeBytes : size, filename: path.basename(outcome.path), path: outcome.path, skippedStyles: job.skippedStyles || [], notes: job.notes || []};
 })();
 try {
  return await Promise.race([work, stalled]);
 } finally {
  clearInterval(watchdog);
  work.catch(() => {});
  if (!slot.wc.isDestroyed()) for (const key of insertedCss) slot.wc.removeInsertedCSS(key).catch(() => {});
  if (jobs.get(job.wc.id) === job) jobs.delete(job.wc.id);
 }
}

// ---- the run ----------------------------------------------------------------
const runner = createRunner({
 readerUrl: () => foreground ? foreground.wc.getURL() : '',
 primarySlot: () => primary,
 setPrimary: slot => {primary = slot;},
 newSlot: createSlot,
 disposeSlot,
 front,
 load,
 rpc,
 exportChapter,
 reveal,
 runSlots: list => {runPageIds = new Set(list.map(slot => slot.wc.id));},
 publish: run => {
  lastRun = run;
  if (panel && !panel.webContents.isDestroyed()) panel.webContents.send('app:run', run);
  const active = !!run && run.status === 'running';
  for (const slot of slots) if (!slot.wc.isDestroyed()) slot.wc.send('run-active', active);
 },
 ended: run => {
  if (updates) updates.idle();
  if (process.env.DREAMY_TEST_RUN) testFinished(run);
 }
});

async function availability(slug) {
 if (typeof slug !== 'string' || !/^[\w-]+$/.test(slug)) return null;
 const controller = new AbortController();
 const timer = setTimeout(() => controller.abort(), 10000);
 try {
  const response = await ses.fetch(`${SITE}/novel/${slug}`, {signal: controller.signal, redirect: 'error', cache: 'no-cache', credentials: 'omit'});
  return response.ok ? DreamyAvailability.parse(await response.text(), slug) : null;
 } catch {
  return null;
 } finally {
  clearTimeout(timer);
 }
}

function selectionInput(m) {
 const number = value => typeof value === 'number' ? value : NaN;
 return {
  mode: String(m.mode || 'current-last'), first: number(m.first), last: number(m.last), count: number(m.count),
  list: typeof m.list === 'string' ? m.list : '', speed: String(m.speed || 'standard'),
  parallel: m.parallel === undefined ? undefined : number(m.parallel),
  webp: m.webp === undefined ? true : m.webp === true,
  loadDelay: number(m.loadDelay), saveDelay: number(m.saveDelay)
 };
}

// ---- shortening titles in EPUBs that already exist ---------------------------
// Sources are folders (scanned including subfolders) and single files. Every EPUB
// remembers the folder it came from so copies can be written into the same
// folder names under the chosen destination.
let epubSources = [];   // {path, kind: 'folder' | 'file'}
let epubFiles = [];     // {file, source, top, rel}
const epubDefaultFolder = () => path.join(settings.outDir, 'Shortened titles');
const epubFolder = () => (typeof settings.epubDir === 'string' && settings.epubDir) || epubDefaultFolder();
async function epubScan() {
 const taken = new Map();   // root folder -> name used in the destination
 const names = new Set();
 const topFor = root => {
  if (taken.has(root)) return taken.get(root);
  const base = path.basename(root) || 'EPUBs';
  let name = base;
  for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} (${n})`;
  names.add(name.toLowerCase());
  taken.set(root, name);
  return name;
 };
 const seen = new Set();
 const files = [];
 const dest = epubFolder();
 epubProgress('scan', {phase: 'start', found: 0, sources: epubSources.length});
 for (let index = 0; index < epubSources.length; index++) {
  const source = epubSources[index];
  if (TEST && process.env.DREAMY_TEST_EPUB) await sleep(JSON.parse(process.env.DREAMY_TEST_EPUB).slowMs || 0);
  const found = await EpubTitles.collect([source.path], {skip: ['Shortened titles'], skipPaths: [dest],
   onProgress: (count, dir) => epubProgress('scan', {phase: 'tick', found: files.length + count, current: dir, source: index + 1, sources: epubSources.length})});
  for (const file of found) {
   if (seen.has(file)) continue;
   seen.add(file);
   const root = source.kind === 'folder' ? source.path : path.dirname(file);
   const rel = source.kind === 'folder' ? path.relative(source.path, path.dirname(file)) : '';
   files.push({file, source: index, top: topFor(root), rel});
  }
 }

 epubFiles = files;
 epubProgress('scan', {phase: 'end', found: files.length});
}
function epubState() {
 return {
  total: epubFiles.length, dest: epubFolder(), isDefaultDest: epubFolder() === epubDefaultFolder(),
  sources: epubSources.map((source, index) => ({path: source.path, kind: source.kind, count: epubFiles.filter(item => item.source === index).length}))
 };
}
async function epubAdd(paths) {
 const list = (Array.isArray(paths) ? paths : []).filter(item => typeof item === 'string' && item).slice(0, 500);
 for (const item of list) {
  const full = path.resolve(item);
  if (epubSources.some(source => source.path === full)) continue;
  let stat;
  try {stat = await fs.promises.stat(full);} catch {continue;}
  if (stat.isDirectory()) epubSources.push({path: full, kind: 'folder'});
  else if (stat.isFile() && /\.epub$/i.test(full)) epubSources.push({path: full, kind: 'file'});
 }
 await epubScan();
 return epubState();
}
async function epubRemove(target) {
 epubSources = epubSources.filter(source => source.path !== target);
 await epubScan();
 return epubState();
}
// Opening and rebuilding EPUBs runs on several cores (lib/epub-pool.js); results
// come back here in the order of the list, and only this process writes files.
const epubPool = createEpubPool();
app.on('will-quit', () => epubPool.close());
const epubEach = (items, start, take) => inOrder(items, {
 ahead: epubPool.size * 4,
 // A book in progress takes a few times its file size in memory.
 budget: os.totalmem() / 16,
 sizeOf: item => fs.promises.stat(item.file).then(stat => stat.size, () => 0),
 start, take
});
let epubPreviewId = 0;
async function epubPreview() {
 const id = ++epubPreviewId;
 const plans = [];
 const failed = [];
 const total = epubFiles.length;
 let done = 0;
 epubProgress('check', {phase: 'start', done: 0, total});
 const titles = {...settings.titles};
 await epubEach([...epubFiles], item => epubPool.plan(item.file, titles), ({file}, {value, error}) => {
  if (id !== epubPreviewId) return false;   // a newer check has started
  if (error) failed.push({name: path.basename(file), error: error.message}); else plans.push(value);
  epubProgress('check', {phase: 'tick', done: ++done, total, current: path.basename(file)});
 });
 if (id !== epubPreviewId) return {stale: true};
 epubProgress('check', {phase: 'end', done: total, total});
 const changed = plans.filter(plan => plan.changed);
 changed.sort((a, b) => a.file.localeCompare(b.file));
 return {
  total, willChange: changed.length, unchanged: plans.length - changed.length, failed: failed.slice(0, 20), failedCount: failed.length,
  examples: changed.slice(0, 4).map(plan => ({before: plan.bookBefore, after: plan.bookAfter, fileBefore: plan.name, fileAfter: plan.fileName, places: plan.places}))
 };
}
const epubSentAt = {};
// Progress goes to the panel at most every 60 ms (start and end always), so a big batch never floods it.
function epubProgress(stage, data) {
 const now = Date.now();
 if (data.phase === 'tick' && !(data.total !== undefined && data.done === data.total) && now - (epubSentAt[stage] || 0) < 60) return;
 epubSentAt[stage] = now;
 if (panel && !panel.webContents.isDestroyed()) panel.webContents.send('app:epub-progress', {stage, ...data, ...(TEST ? {at: now} : {})});
}
// An update never restarts the app while EPUBs are being worked on.
let epubTasks = 0;
async function epubBusy(task) {
 epubTasks++;
 try {return await task();} finally {
  if (!--epubTasks && updates) updates.idle();
 }
}
const yieldToUi = () => new Promise(resolve => setImmediate(resolve));
async function epubApply(mode) {
 if (!epubFiles.length) throw Error('Add some EPUBs first.');
 if (mode !== 'copy' && mode !== 'replace') throw Error('Choose whether to save copies or replace the originals.');
 const files = [...epubFiles];
 if (mode === 'replace' && !(TEST && process.env.DREAMY_TEST_EPUB)) {
  const answer = await dialog.showMessageBox(win, {
   type: 'warning', buttons: ['Replace originals', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
   message: `Replace the original files of up to ${files.length} EPUB${files.length === 1 ? '' : 's'}?`,
   detail: 'Each changed EPUB is rewritten in place (and renamed if “File name” is on). Unchanged files are left alone. This cannot be undone; choose “Save copies” to keep the originals.'
  });
  if (answer.response !== 0) return {cancelled: true};
 }
 const folder = epubFolder();
 const results = {converted: 0, unchanged: 0, failed: [], folder: mode === 'copy' ? folder : null, files: []};
 let done = 0;
 const taken = new Set();
 const free = (dir, name, original) => {
  let candidate = path.join(dir, name);
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  for (let n = 1; (candidate !== original && fs.existsSync(candidate)) || taken.has(candidate); n++) candidate = path.join(dir, `${base} (${n})${ext}`);
  taken.add(candidate);
  return candidate;
 };
 epubProgress('apply', {phase: 'start', done: 0, total: files.length});
 const titles = {...settings.titles};
 await epubEach(files, item => epubPool.build(item.file, titles), async (item, {value: built, error: problem}) => {
  const file = item.file;
  try {
   if (problem) throw problem;
   if (!built.buffer) {
    results.unchanged++;
   } else if (mode === 'copy') {
    // Same folder names as the sources: <destination>/<source folder>/<subfolders>/<book>.epub
    const dir = path.join(folder, item.top, item.rel);
    fs.mkdirSync(dir, {recursive: true});
    const target = free(dir, built.fileName, null);
    fs.writeFileSync(target, built.buffer);
    results.converted++;
    results.files.push(path.relative(folder, target));
   } else {
    const dir = path.dirname(file);
    const target = free(dir, built.fileName, file);
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, built.buffer);
    // The new file is in place before the old one goes.
    fs.renameSync(temp, target);
    if (target !== file) {try {fs.unlinkSync(file);} catch {}}
    results.converted++;
    results.files.push(path.basename(target));
   }
  } catch (error) {
   results.failed.push({name: path.basename(file), error: String(error && error.message || error).slice(0, 200)});
  }
  epubProgress('apply', {phase: 'tick', done: ++done, total: files.length, current: path.basename(file)});
  await yieldToUi();
  if (TEST && process.env.DREAMY_TEST_EPUB) await sleep(JSON.parse(process.env.DREAMY_TEST_EPUB).slowMs || 0);
 });
 epubProgress('apply', {phase: 'end', done, total: files.length, failed: results.failed.length});
 results.failedCount = results.failed.length;
 results.failed = results.failed.slice(0, 20);
 results.files = results.files.slice(0, 5);
 if (mode === 'replace') await epubScan();   // names changed; the sources are looked at again
 return results;
}

function styleState() {
 return {styles: Styles.summary(settings.styleLibrary), includeStyle: settings.includeStyle, readerMode: settings.readerMode, stopOnEmpty: settings.stopOnEmpty, titles: settings.titles};
}

function registerPanelIpc() {
 const fromPanel = event => event.sender === panel.webContents;
 const guard = handler => async (event, ...args) => {
  if (!fromPanel(event)) return {error: 'Not allowed.'};
  try {return await handler(...args);} catch (error) {return {error: error.message};}
 };
 ipcMain.handle('app:state', guard(() => {panelAnswered(); return {
  run: lastRun, readerUrl: foreground ? foreground.wc.getURL() : '', outDir: settings.outDir, version: VERSION,
  update: updates ? updates.state() : null, autoUpdate: settings.autoUpdate,
  ...styleState()
 };}));
 ipcMain.handle('app:style-toggle', guard((id, enabled) => {
  if (runner.current()?.status === 'running') throw Error('Change styles after the run.');
  settings.styleLibrary = Styles.setEnabled(settings.styleLibrary, String(id), enabled === true);
  saveSettings();
  return styleState();
 }));
 ipcMain.handle('app:style-options', guard(options => {
  if (runner.current()?.status === 'running') throw Error('Change styles after the run.');
  if (options && typeof options.includeStyle === 'boolean') settings.includeStyle = options.includeStyle;
  if (options && typeof options.readerMode === 'boolean') settings.readerMode = options.readerMode;
  if (options && typeof options.stopOnEmpty === 'boolean') settings.stopOnEmpty = options.stopOnEmpty;
  if (options && options.titles && typeof options.titles === 'object') {
   for (const place of TITLE_PLACES) if (typeof options.titles[place] === 'boolean') settings.titles[place] = options.titles[place];
  }
  saveSettings();
  return styleState();
 }));
 ipcMain.handle('app:style-import', guard(async () => {
  if (runner.current()?.status === 'running') throw Error('Import styles after the run.');
  const result = await dialog.showOpenDialog(win, {title: 'Import Save as eBook styles', properties: ['openFile'], filters: [{name: 'Styles export', extensions: ['json']}]});
  if (result.canceled || !result.filePaths[0]) return styleState();
  const stat = fs.statSync(result.filePaths[0]);
  if (stat.size > 5 * 1024 * 1024) throw Error('That file is too large to be a styles export.');
  const imported = Styles.fromExport(fs.readFileSync(result.filePaths[0], 'utf8'));
  settings.styleLibrary = imported.library;
  saveSettings();
  return {...styleState(), imported: imported.library.entries.length, stripped: imported.stripped};
 }));
 ipcMain.handle('app:epub-add', guard(paths => epubBusy(() => epubAdd(paths))));
 ipcMain.handle('app:epub-state', guard(() => epubState()));
 ipcMain.handle('app:epub-remove', guard(target => epubRemove(String(target))));
 ipcMain.handle('app:epub-clear', guard(async () => {epubSources = []; await epubScan(); return epubState();}));
 ipcMain.handle('app:epub-pick-files', guard(async () => {
  const result = await dialog.showOpenDialog(win, {title: 'Add EPUB files', properties: ['openFile', 'multiSelections'], filters: [{name: 'EPUB books', extensions: ['epub']}]});
  return result.canceled ? {cancelled: true} : epubBusy(() => epubAdd(result.filePaths));
 }));
 ipcMain.handle('app:epub-pick-folder', guard(async () => {
  const result = await dialog.showOpenDialog(win, {title: 'Add folders to scan for EPUBs (you can pick several)', properties: ['openDirectory', 'multiSelections']});
  return result.canceled ? {cancelled: true} : epubBusy(() => epubAdd(result.filePaths));
 }));
 ipcMain.handle('app:epub-choose-dest', guard(async () => {
  const result = await dialog.showOpenDialog(win, {title: 'Choose where the shortened copies go', defaultPath: epubFolder(), properties: ['openDirectory', 'createDirectory']});
  if (result.canceled) return {cancelled: true};
  settings.epubDir = result.filePaths[0] === epubDefaultFolder() ? null : result.filePaths[0];
  saveSettings();
  await epubScan();
  return epubState();
 }));
 ipcMain.handle('app:epub-reset-dest', guard(async () => {settings.epubDir = null; saveSettings(); await epubScan(); return epubState();}));
 ipcMain.handle('app:epub-preview', guard(() => epubBusy(() => epubPreview())));
 ipcMain.handle('app:epub-apply', guard(mode => epubBusy(() => epubApply(mode))));
 ipcMain.handle('app:epub-open-folder', guard(async () => {
  fs.mkdirSync(epubFolder(), {recursive: true});
  const problem = await shell.openPath(epubFolder());
  return problem ? {error: problem} : {};
 }));
 ipcMain.handle('app:style-reset', guard(() => {
  if (runner.current()?.status === 'running') throw Error('Change styles after the run.');
  settings.styleLibrary = Styles.defaultLibrary();
  saveSettings();
  return styleState();
 }));
 ipcMain.handle('app:start', guard(m => {
  skipExtras = !m || m.skipExtras !== false;
  return runner.start(selectionInput(m || {}));
 }));
 ipcMain.handle('app:stop', guard(id => runner.stop(typeof id === 'string' ? id : undefined)));
 ipcMain.handle('app:availability', guard(slug => availability(slug)));
 ipcMain.handle('app:choose-dir', guard(async () => {
  const result = await dialog.showOpenDialog(win, {title: 'Choose where to save EPUB files', defaultPath: settings.outDir, properties: ['openDirectory', 'createDirectory']});
  if (!result.canceled && result.filePaths[0]) {
   settings.outDir = result.filePaths[0];
   saveSettings();
  }
  return {outDir: settings.outDir};
 }));
 ipcMain.handle('app:open-dir', guard(async () => {
  fs.mkdirSync(settings.outDir, {recursive: true});
  const problem = await shell.openPath(settings.outDir);
  return problem ? {error: problem} : {};
 }));
 ipcMain.handle('app:update-check', guard(() => updates.check(true)));
 ipcMain.handle('app:update-install', guard(() => ({ok: updates.installNow(), busy: isBusy()})));
 ipcMain.handle('app:update-download', guard(() => {updates.openDownload(); return {};}));
 ipcMain.handle('app:update-auto', guard(on => {settings.autoUpdate = on === true; saveSettings(); return {autoUpdate: settings.autoUpdate};}));
 ipcMain.handle('app:nav', guard(action => {
  if (!foreground) return {};
  const history = foreground.wc.navigationHistory;
  if (action === 'back' && history.canGoBack()) history.goBack();
  else if (action === 'forward' && history.canGoForward()) history.goForward();
  else if (action === 'reload') foreground.wc.reload();
  else if (action === 'home') foreground.wc.loadURL(SITE + '/');
  return {};
 }));
}

// ---- window -----------------------------------------------------------------
function buildMenu() {
 const reload = () => foreground && foreground.wc.reload();
 Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(process.platform === 'darwin' ? [{role: 'appMenu'}] : []),
  {label: 'File', submenu: [{label: 'Check for updates…', click: () => {
   updates.check(true).then(state => {
    if (state.status === 'unavailable' || state.status === 'error') dialog.showMessageBox(win, {type: 'info', message: 'Could not check for updates', detail: state.message});
   });
   panel.webContents.executeJavaScript(`document.querySelector('[data-tab="settings"]').click();document.getElementById('updates-card').scrollIntoView()`).catch(() => {});
  }}, {type: 'separator'}, {label: 'Open save folder', click: () => {fs.mkdirSync(settings.outDir, {recursive: true}); shell.openPath(settings.outDir);}}, {label: 'Save page report (for bug reports)', click: async () => {
   if (!foreground) return;
   try {
    const file = await writeDiagnostic(foreground, 'current', {});
    shell.showItemInFolder(file);
   } catch (error) {
    dialog.showErrorBox('Could not save a page report', String(error && error.message || error));
   }
  }}, {type: 'separator'}, {role: 'quit'}]},
  {label: 'Edit', submenu: [{role: 'undo'}, {role: 'redo'}, {type: 'separator'}, {role: 'cut'}, {role: 'copy'}, {role: 'paste'}, {role: 'selectAll'}]},
  {label: 'View', submenu: [
   {label: 'Reload page', accelerator: 'CmdOrCtrl+R', click: reload},
   {label: 'Zoom in', accelerator: 'CmdOrCtrl+Plus', click: () => foreground && foreground.wc.setZoomLevel(foreground.wc.getZoomLevel() + 0.5)},
   {label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: () => foreground && foreground.wc.setZoomLevel(foreground.wc.getZoomLevel() - 0.5)},
   {label: 'Actual size', accelerator: 'CmdOrCtrl+0', click: () => foreground && foreground.wc.setZoomLevel(0)},
   {type: 'separator'},
   {label: 'Developer tools (page)', accelerator: 'CmdOrCtrl+Shift+I', click: () => foreground && foreground.wc.openDevTools({mode: 'detach'})}
  ]}
 ]));
}

async function createWindow() {
 loadSettings();
 ses = session.fromPartition(PARTITION);
 watchDownloads();
 // Pages may not use the camera, microphone, location and the like.
 ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
 ses.webRequest.onBeforeRequest((details, callback) => callback({cancel: isExtra(details)}));
 win = new BaseWindow({width: 1400, height: 900, minWidth: 900, minHeight: 560, title: 'Dreamy Chapter Saver', backgroundColor: '#101a27', icon: path.join(__dirname, 'build', 'icon.png')});
 panel = new WebContentsView({webPreferences: {preload: path.join(__dirname, 'preload-panel.js'), contextIsolation: true, sandbox: true, nodeIntegration: false}});
 win.contentView.addChildView(panel);
 panel.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
 panel.webContents.on('will-navigate', event => event.preventDefault());
 registerPanelIpc();
 primary = createSlot();
 foreground = primary;
 layout();
 win.on('resize', layout);
 win.on('closed', () => app.quit());
 buildMenu();
 await panel.webContents.loadFile(path.join(__dirname, 'panel', 'index.html'));
 const startUrl = process.env.DREAMY_START_URL || settings.lastUrl || SITE + '/';
 primary.url = startUrl;
 primary.wc.loadURL(startUrl).catch(() => {});
 primary.wc.on('did-navigate', (_e, url) => {if (isSiteUrl(url) && runner.current()?.status !== 'running') {settings.lastUrl = url; saveSettings();}});
 if (process.env.DREAMY_TEST_RUN) startTest();
 if (process.env.DREAMY_TEST_EPUB) startEpubTest();
 startUpdates();
 // The window is up and the panel is talking to this code: it works.
 await panelWorks;
 boot.confirm();
 if (process.env.DREAMY_TEST_UPDATE) startUpdateTest();
}

// ---- self-updating (lib/updater.js) -----------------------------------------
let updates = null;
const isBusy = () => runner.current()?.status === 'running' || epubTasks > 0;
let panelAnswered;
const panelWorks = new Promise(resolve => {panelAnswered = resolve;});
function startUpdates() {
 let updater = null;
 // Only the built app updates itself; `npm start` and the tests do not. The
 // update test (test/code-update.js) brings its own download server.
 const releases = TEST ? process.env.DREAMY_TEST_RELEASES : app.isPackaged && RELEASES;
 if (app.isPackaged && !TEST) {
  try {
   updater = require('electron-updater').autoUpdater;
   updater.logger = null;
  } catch (error) {console.error(error);}
 }
 updates = createUpdateManager({
  updater,
  codeUpdates: releases ? createCodeUpdates({boot, current: VERSION, releases, fetch: (url, options) => net.fetch(url, options)}) : null,
  failedVersion: boot.failed(),
  currentVersion: VERSION,
  installedVersion: boot.bundled,
  platform: process.platform,
  arch: process.arch,
  portable: !!process.env.PORTABLE_EXECUTABLE_DIR,
  isBusy,
  autoCheck: () => settings.autoUpdate,
  publish: state => {if (panel && !panel.webContents.isDestroyed()) panel.webContents.send('app:update', state);},
  ask: async question => TEST ? 0 : (await dialog.showMessageBox(win, {type: 'info', ...question})).response,
  openUrl: url => shell.openExternal(url),
  // Silent: the installer's windows would ask everything again.
  quitAndInstall: () => updater.quitAndInstall(true, true),
  restart: () => {boot.relaunch(); app.quit();}
 });
 updates.start();
}

// ---- test hooks (environment variables only) -------------------------------
async function shot(name) {
 if (!process.env.DREAMY_TEST_SHOTS) return;
 fs.mkdirSync(process.env.DREAMY_TEST_SHOTS, {recursive: true});
 for (const [label, view] of [['panel', panel], ['reader', foreground && foreground.view]]) {
  if (!view) continue;
  const image = await view.webContents.capturePage();
  fs.writeFileSync(path.join(process.env.DREAMY_TEST_SHOTS, `${name}-${label}.png`), image.toPNG());
 }
}
function startTest() {
 const config = JSON.parse(process.env.DREAMY_TEST_RUN);
 panel.webContents.on('console-message', event => console.log('PANEL-CONSOLE', event.level, event.message));
 (async () => {
  await load(primary, config.url);
  await sleep(config.settleMs ?? 500);
  if (config.ui) {
   await sleep(800);
   if (config.ui.openStyles) await panel.webContents.executeJavaScript(`document.getElementById('titles-section').open=true;document.getElementById('titles-section').scrollIntoView()`);
   await sleep(200);
   await shot('1-form');
   await panel.webContents.executeJavaScript(`(()=>{const e=id=>document.getElementById(id);e('mode').value=${JSON.stringify(config.ui.mode)};e('mode').dispatchEvent(new Event('change'));e('first').value=${config.ui.first};e('last').value=${config.ui.last};e('parallel').value=${JSON.stringify(String(config.ui.parallel || 4))};e('start').click();})()`);
   setTimeout(() => shot('2-running').catch(console.error), config.ui.shotAfterMs || 3500);
   return;
  }
  skipExtras = config.start.skipExtras !== false;
  if (config.titles) Object.assign(settings.titles, config.titles);
  const result = await runner.start(selectionInput(config.start));
  if (config.stopWhenSaved) {
   const timer = setInterval(() => {
    const run = runner.current();
    if (run && run.saved >= config.stopWhenSaved && run.status === 'running') {runner.stop(); clearInterval(timer);}
   }, 20);
  }
  if (config.escapeAfterMs) {
   setTimeout(() => {
    foreground.wc.focus();
    foreground.wc.sendInputEvent({type: 'keyDown', keyCode: 'Escape'});
    foreground.wc.sendInputEvent({type: 'keyUp', keyCode: 'Escape'});
   }, config.escapeAfterMs);
  }
  if (config.navigateAfterMs) {
   setTimeout(() => foreground.wc.loadURL(`${SITE}/novel/${config.navigateSlug || 'x'}/chapter/1`), config.navigateAfterMs);
  }
 })().catch(error => {
  fs.writeFileSync(config.result, JSON.stringify({startError: error.message}));
  app.quit();
 });
}
function startEpubTest() {
 const config = JSON.parse(process.env.DREAMY_TEST_EPUB);
 (async () => {
  await sleep(1200);
  if (config.titles) Object.assign(settings.titles, config.titles);
  const out = {};
  // The panel is driven by its own buttons; the file chooser answers with the test paths.
  if (config.dest) {settings.epubDir = config.dest; saveSettings();}
  dialog.showOpenDialog = async () => ({canceled: false, filePaths: config.paths});
  const click = id => panel.webContents.executeJavaScript(`document.getElementById(${JSON.stringify(id)}).click()`);
  await panel.webContents.executeJavaScript(`document.querySelector('[data-tab="epubs"]').click()`);
  await panel.webContents.executeJavaScript(`window.__prog=[];dreamyApp.onEpubProgress(m=>window.__prog.push(m));0`);
  // Waits for a stage to finish, so a batch of any size can be tested.
  const finished = async stage => {
   for (let tries = 0; tries < 900 && !await panel.webContents.executeJavaScript(`window.__prog.some(m=>m.stage===${JSON.stringify(stage)}&&m.phase==='end')`); tries++) await sleep(100);
  };
  await click('epub-scan');
  if (config.quitDuringCheck) {await sleep(100); win.close(); return;}
  if (config.slowMs) {await sleep(config.slowMs * 1.5); await shot('epub-scanning'); await sleep(config.slowMs * 3);}
  await finished('check');
  await sleep(500);
  await shot('epub-1');
  out.collected = {count: epubFiles.length, sources: epubState().sources};
  out.panelSummary = await panel.webContents.executeJavaScript(`document.getElementById('epub-summary').textContent`);
  if (config.mode === 'replace') await panel.webContents.executeJavaScript(`document.querySelector('input[name="epub-mode"][value="replace"]').click()`);
  await click('epub-apply');
  await sleep(config.slowMs ? config.slowMs * 2 : 0);
  if (config.slowMs) {await panel.webContents.executeJavaScript(`document.getElementById('bar-apply').scrollIntoView({block:'center'})`); await sleep(150); await shot('epub-mid');}
  if (config.mode === 'replace' || !/^0 of/.test(out.panelSummary)) await finished('apply');
  await sleep(500);
  out.progress = await panel.webContents.executeJavaScript(`window.__prog`);
  out.panelResult = await panel.webContents.executeJavaScript(`document.getElementById('epub-result').textContent`);
  await panel.webContents.executeJavaScript(`document.querySelector('#epub-apply').scrollIntoView()`);
  await sleep(200);
  await shot('epub-2');
  for (const tab of ['save', 'settings']) {
   await panel.webContents.executeJavaScript(`document.querySelector('[data-tab="${tab}"]').click()`);
   await sleep(300);
   await shot('tab-' + tab);
  }
  fs.writeFileSync(config.result, JSON.stringify(out));
  app.quit();
 })().catch(error => {fs.writeFileSync(config.result, JSON.stringify({error: error.stack})); app.quit();});
}
// One line per start in config.log: which code runs, and how its update check went.
function startUpdateTest() {
 const config = JSON.parse(process.env.DREAMY_TEST_UPDATE);
 const log = data => fs.appendFileSync(config.log, JSON.stringify({version: VERSION, bundled: boot.bundled, ...data}) + '\n');
 (async () => {
  const shown = await panel.webContents.executeJavaScript(`document.getElementById('version').textContent`);
  const book = await epubPool.plan(config.book, settings.titles).then(plan => plan.bookAfter, error => 'failed: ' + error.message);
  const state = updates.state();
  log({event: 'start', shown, book, failed: boot.failed(), message: state.message});
  if ((VERSION !== boot.bundled && !config.checkAgain) || (boot.failed() && !config.checkFailed)) return app.quit();
  if (config.busy) epubTasks++;
  await updates.check(!!config.byHand);
  while (['checking', 'downloading'].includes(updates.state().status)) await sleep(20);
  log({event: 'checked', ...updates.state()});
  if (config.busy) {
   const installed = updates.installNow();
   await sleep(1000);   // a restart would have happened by now
   log({event: 'busy', installed});
   epubTasks--;
   if (config.quitInstead) return app.quit();
   updates.idle();
  } else if (updates.state().status !== 'ready') app.quit();
 })().catch(error => {log({event: 'error', error: error.stack}); app.quit();});
}
function testFinished(run) {
 const config = JSON.parse(process.env.DREAMY_TEST_RUN);
 setTimeout(async () => {
  await shot('3-done').catch(console.error);
  fs.writeFileSync(config.result, JSON.stringify({run, url: foreground && foreground.wc.getURL(), slots: slots.size}));
  app.quit();
 }, config.afterMs ?? 800);
}

app.whenReady().then(createWindow).catch(error => {if (!boot.fail(error)) throw error;});
app.on('window-all-closed', () => app.quit());
