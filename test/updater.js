'use strict';
// Checks lib/updater.js against a fake electron-updater. Plain node, no Electron.
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {createUpdateManager, downloadUrl} = require('../lib/updater.js');

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

function fake(script) {
 const u = new EventEmitter();
 u.checks = 0;
 u.checkForUpdates = async () => {u.checks++; await script(u);};
 return u;
}
function make(overrides) {
 const log = {states: [], asked: [], opened: [], installed: 0, restarted: 0};
 let busy = false;
 const o = {
  currentVersion: '2.10.0', installedVersion: '2.10.0', codeUpdates: null, platform: 'win32', arch: 'x64', portable: false,
  isBusy: () => busy, autoCheck: () => true,
  publish: s => log.states.push(s), ask: async q => {log.asked.push(q); return 0;},
  openUrl: url => log.opened.push(url), quitAndInstall: () => log.installed++, restart: () => log.restarted++,
  ...overrides
 };
 const m = createUpdateManager(o);
 return {m, log, setBusy: b => {busy = b;}};
}

const cases = {
 async 'windows installer downloads, then offers a restart'() {
  const updater = fake(async u => {
   u.emit('checking-for-update');
   u.emit('update-available', {version: '2.11.0'});
   u.emit('download-progress', {percent: 42.4});
   u.emit('update-downloaded', {version: '2.11.0'});
  });
  const {m, log} = make({updater});
  m.start(1e9);
  assert.equal(updater.autoDownload, true);
  assert.equal(updater.autoInstallOnAppQuit, true);
  await m.check(true);
  await tick();
  assert.ok(log.states.some(s => s.status === 'downloading' && s.percent === 42));
  assert.equal(m.state().status, 'ready');
  assert.equal(log.asked.length, 1);
  assert.match(log.asked[0].message, /2\.11\.0 is ready/);
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(log.installed, 1);
 },
 async 'a code-only update goes in place, for the portable app too, without the installer'() {
  for (const portable of [false, true]) {
   const updater = fake(async () => {throw Error('must not be asked');});
   const codeUpdates = {check: async () => ({action: 'code', manifest: {version: '2.12.0'}}), download: async (m, progress) => {progress(50.7); progress(100);}};
   const {m, log} = make({updater, codeUpdates, portable});
   m.start(1e9);
   await m.check(false);
   await tick();
   assert.ok(log.states.some(s => s.status === 'downloading' && s.percent === 50 && s.version === '2.12.0'));
   assert.equal(m.state().status, 'ready');
   assert.equal(updater.checks, 0);
   await new Promise(resolve => setTimeout(resolve, 350));
   assert.deepEqual([log.restarted, log.installed, log.opened.length], [1, 0, 0]);
  }
 },
 async 'a new Electron goes through the installer, or the download page for portable'() {
  const codeUpdates = {check: async () => ({action: 'installer', manifest: {version: '3.0.0'}}), download: async () => {throw Error('must not download');}};
  const updater = () => fake(async u => {u.emit('update-available', {version: '3.0.0'}); if (u.autoDownload) u.emit('update-downloaded', {version: '3.0.0'});});
  const installed = make({updater: updater(), codeUpdates});
  installed.m.start(1e9);
  await installed.m.check(false);
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.deepEqual([installed.log.installed, installed.log.restarted], [1, 0]);
  const portable = make({updater: updater(), codeUpdates, portable: true});
  portable.m.start(1e9);
  await portable.m.check(false);
  await tick();
  assert.match(portable.log.opened[0], /3\.0\.0-win-portable\.exe$/);
 },
 async 'without update information a newer running code is never replaced by the same or an older installer'() {
  const updater = fake(async () => {});
  const codeUpdates = {check: async () => ({action: 'unknown'})};
  const {m} = make({updater, codeUpdates, currentVersion: '2.12.0'});
  m.start(1e9);
  await m.check(true);
  assert.equal(updater.checks, 0);
  assert.equal(m.state().status, 'error');
  const plain = make({updater, codeUpdates});
  plain.m.start(1e9);
  await plain.m.check(true);
  assert.equal(updater.checks, 1);
 },
 async 'failed small updates leave a message and can be tried again; restart waits for saving'() {
  let broken = true;
  const codeUpdates = {check: async () => ({action: 'code', manifest: {version: '2.12.0'}}), download: async () => {if (broken) throw Error('The update download was cut short.');}};
  const {m, log, setBusy} = make({updater: null, codeUpdates});
  m.start(1e9);
  await m.check(false);
  await tick();
  assert.equal(m.state().status, 'error');
  assert.match(m.state().message, /cut short/);
  assert.equal(log.asked.length, 0);
  broken = false;
  setBusy(true);
  await m.check(false);
  await tick();
  assert.equal(m.state().status, 'ready');
  assert.equal(m.installNow(), false);
  setBusy(false);
  m.idle();
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(log.restarted, 1);
 },
 async 'mac only tells and opens the right download'() {
  const updater = fake(async u => u.emit('update-available', {version: '2.11.0'}));
  const {m, log} = make({updater, platform: 'darwin', arch: 'arm64'});
  m.start(1e9);
  assert.equal(updater.autoDownload, false);
  await m.check(false);
  await tick();
  assert.equal(m.state().status, 'available');
  assert.equal(log.asked.length, 1);
  assert.deepEqual(log.opened, ['https://github.com/DeadOblivion78/dreamy-chapter-saver-releases/releases/download/v2.11.0/Dreamy-Chapter-Saver-2.11.0-mac-arm64.dmg']);
  assert.equal(log.installed, 0);
 },
 async 'portable only tells'() {
  const updater = fake(async u => u.emit('update-available', {version: '3.0.0'}));
  const {m, log} = make({updater, portable: true});
  m.start(1e9);
  assert.equal(updater.autoDownload, false);
  await m.check(false);
  await tick();
  assert.match(log.opened[0], /3\.0\.0-win-portable\.exe$/);
 },
 async 'no prompt while saving; it shows when the run ends'() {
  const updater = fake(async u => u.emit('update-downloaded', {version: '2.11.0'}));
  const {m, log, setBusy} = make({updater, ask: async q => {log.asked.push(q); return 1;}});
  m.start(1e9);
  setBusy(true);
  await m.check(false);
  await tick();
  assert.equal(log.asked.length, 0);
  setBusy(false);
  m.idle();
  await tick();
  assert.equal(log.asked.length, 1);
  // "Later": not asked again for the same version by an automatic check.
  await m.check(false);
  await tick();
  assert.equal(log.asked.length, 1);
 },
 async 'up to date and errors are reported in the panel state'() {
  let mode = 'latest';
  const updater = fake(async u => {
   if (mode === 'latest') u.emit('update-not-available', {version: '2.10.0'});
   else throw Error('getaddrinfo ENOTFOUND github.com');
  });
  const {m} = make({updater});
  m.start(1e9);
  await m.check(true);
  assert.equal(m.state().status, 'latest');
  mode = 'offline';
  await m.check(true);
  assert.equal(m.state().status, 'error');
  assert.match(m.state().message, /connection/);
 },
 async 'without electron-updater (npm start, tests) it says so'() {
  const {m, log} = make({updater: null});
  m.start(1e9);
  assert.equal(m.state().status, 'unavailable');
  assert.equal(log.states.length, 1);
  await m.check(true);
  assert.equal(m.state().status, 'unavailable');
 },
 async 'mac stays quiet when the newest release has no Mac build'() {
  const updater = fake(async () => {throw new Error('Cannot find latest-mac.yml in the latest release artifacts (https://github.com/x/y/releases/download/v2.10.1/latest-mac.yml): HttpError: 404');});
  const {m, log} = make({updater, platform: 'darwin', arch: 'arm64'});
  m.start(1e9);
  await m.check(false);
  assert.equal(m.state().status, 'error');
  assert.equal(m.state().message, 'No Mac download for the newest version yet.');
  assert.equal(log.asked.length, 0);
  assert.equal(log.opened.length, 0);
 },
 async 'download links'() {
  assert.match(downloadUrl('v2.11.0', 'darwin', 'x64'), /2\.11\.0-mac-x64\.dmg$/);
  assert.match(downloadUrl('2.11.0', 'win32', 'arm64', false), /2\.11\.0-win-arm64\.exe$/);
  assert.match(downloadUrl('2.11.0', 'linux', 'x64'), /releases\/tag\/v2\.11\.0$/);
 }
};

(async () => {
 let failed = 0;
 for (const [name, run] of Object.entries(cases)) {
  try {await run(); console.log('PASS', name);} catch (error) {failed++; console.log('FAIL', name, '\n', error);}
 }
 if (failed) {console.log(`${failed} updater checks failed`); process.exit(1);}
 console.log('updater: all passed');
 process.exit(0);
})();
