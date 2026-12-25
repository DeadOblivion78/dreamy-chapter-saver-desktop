'use strict';
// Self-updating from the public downloads repo's GitHub releases.
//
// Most versions change only the app's own code. That is a small download that
// goes in place in the installed and the portable app alike (codeUpdates, see
// lib/code-update.js): it runs from the next start on, with no installer.
//
// Only when the program around it changes (a new Electron, or boot.js) is the
// whole app needed. The Windows installer then downloads in the background and
// installs without its windows when you restart or quit. Mac and the Windows
// portable .exe cannot replace themselves, so there the app says a new version
// is ready and opens its download.
//
// The electron-updater object is passed in, so the logic can be tested with a
// fake one (test/updater.js). It compares against the installed program's
// version, which can be older than the running code; it is therefore only asked
// after codeUpdates found something newer than the running code.

const OWNER = 'DeadOblivion78';
const REPO = 'dreamy-chapter-saver-releases';
const RELEASES = `https://github.com/${OWNER}/${REPO}/releases`;
const RECHECK_MS = 6 * 60 * 60 * 1000;

function downloadUrl(version, platform, arch, portable) {
 const v = String(version).replace(/^v/, '');
 if (platform === 'darwin') return `${RELEASES}/download/v${v}/Dreamy-Chapter-Saver-${v}-mac-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`;
 if (platform === 'win32' && portable) return `${RELEASES}/download/v${v}/Dreamy-Chapter-Saver-${v}-win-portable.exe`;
 if (platform === 'win32') return `${RELEASES}/download/v${v}/Dreamy-Chapter-Saver-${v}-win-${arch === 'arm64' ? 'arm64' : 'x64'}.exe`;
 return `${RELEASES}/tag/v${v}`;
}

/**
 * @param {object} o
 * @param {object|null} o.updater   electron-updater's autoUpdater (null = not available, e.g. not installed app)
 * @param {object|null} o.codeUpdates  small updates, from createCodeUpdates (null = not available)
 * @param {string|null} o.failedVersion  update that did not start and was undone, see boot.js
 * @param {string} o.currentVersion  version of the running code
 * @param {string} o.installedVersion  version of the installed program (the same, or older)
 * @param {string} o.platform       process.platform
 * @param {string} o.arch           process.arch
 * @param {boolean} o.portable      running the Windows portable .exe
 * @param {() => boolean} o.isBusy  true while chapters or EPUBs are being saved
 * @param {() => boolean} o.autoCheck  setting: check on launch and every few hours
 * @param {(state) => void} o.publish  send the state to the panel
 * @param {(question) => Promise<number>} o.ask  show a dialog; resolves with the button index
 * @param {(url) => void} o.openUrl
 * @param {() => void} o.quitAndInstall  run the downloaded installer
 * @param {() => void} o.restart  start again, with the new code
 */
function createUpdateManager(o) {
 const selfInstall = o.platform === 'win32' && !o.portable;
 const undone = version => `Version ${version} did not start properly, so the app went back to ${o.currentVersion}.`;
 let state = {
  status: o.updater || o.codeUpdates ? 'idle' : 'unavailable',
  current: o.currentVersion,
  version: null,
  percent: 0,
  message: !o.updater && !o.codeUpdates ? 'Updates work in the installed app.' : o.failedVersion ? undone(o.failedVersion) : '',
  small: false,   // the update found is code only
  selfInstall,
  releasesUrl: RELEASES
 };
 let manual = false;
 let promptedFor = null;
 let promptWaiting = false;
 let timer = null;

 const set = patch => {state = {...state, ...patch}; o.publish(state);};

 async function prompt() {
  if (promptedFor === state.version) return;
  if (o.isBusy()) {promptWaiting = true; return;}
  promptWaiting = false;
  promptedFor = state.version;
  if (state.status === 'ready') {
   const choice = await o.ask({
    title: 'Update ready',
    message: `Dreamy Chapter Saver ${state.version} is ready.`,
    detail: state.small
     ? 'Restart now to use it (a few seconds), or keep working: you get it the next time you open the app.'
     : 'This one updates the whole program. Restart now and the app closes for a moment while it does, or keep working: it installs by itself when you quit.',
    buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1
   });
   if (choice === 0) installNow();
  } else if (state.status === 'available' && !selfInstall) {
   const choice = await o.ask({
    title: 'New version available',
    message: `Dreamy Chapter Saver ${state.version} is available (you have ${state.current}).`,
    detail: o.platform === 'darwin'
     ? 'Download it, open the .dmg and drag the app to Applications to replace this one. Your settings are kept.'
     : 'Download the new portable .exe and use it instead of this one. Your settings are kept.',
    buttons: ['Download', 'Later'], defaultId: 0, cancelId: 1
   });
   if (choice === 0) openDownload();
  }
 }

 function wire() {
  const u = o.updater;
  u.autoDownload = selfInstall;
  u.autoInstallOnAppQuit = selfInstall;
  u.allowPrerelease = false;
  u.on('checking-for-update', () => set({status: 'checking', small: false, message: ''}));
  u.on('update-not-available', () => {
   set({status: 'latest', version: null, message: ''});
   manual = false;
  });
  u.on('update-available', info => {
   set({status: selfInstall ? 'downloading' : 'available', version: info && info.version, percent: 0, message: ''});
   manual = false;
   if (!selfInstall) prompt().catch(() => {});
  });
  u.on('download-progress', p => set({status: 'downloading', percent: Math.max(0, Math.min(100, Math.round((p && p.percent) || 0)))}));
  u.on('update-downloaded', info => {
   set({status: 'ready', version: (info && info.version) || state.version, percent: 100});
   prompt().catch(() => {});
  });
  u.on('error', error => {
   // A check that fails on its own (offline, GitHub busy) stays quiet; the
   // next one runs in a few hours.
   set({status: 'error', message: friendly(error)});
   manual = false;
  });
 }

 function friendly(error) {
  const text = String((error && error.message) || error || '');
  if (/ENOTFOUND|ENETUNREACH|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET|net::|fetch failed/i.test(text)) return 'Could not reach GitHub. Check your connection.';
  // While Mac builds are paused, the newest release has no latest-mac.yml.
  if (/latest-mac\.yml/i.test(text)) return 'No Mac download for the newest version yet.';
  if (/404|Unable to find latest version|No published versions/i.test(text)) return 'No downloadable release found yet.';
  return text.split('\n')[0].slice(0, 200) || 'Update check failed.';
 }

 async function check(byHand) {
  if (!o.updater && !o.codeUpdates) return state;
  if (['checking', 'downloading'].includes(state.status)) return state;
  if (state.status === 'ready') {if (byHand) {promptedFor = null; prompt().catch(() => {});} return state;}
  manual = !!byHand;
  if (byHand) promptedFor = null;
  if (o.codeUpdates) {
   set({status: 'checking', small: false, message: ''});
   let found;
   try {found = await o.codeUpdates.check(!!byHand);} catch (error) {set({status: 'error', message: friendly(error)}); return state;}
   const version = found.manifest && found.manifest.version;
   if (found.action === 'latest') {set({status: 'latest', version: null}); return state;}
   if (found.action === 'skipped') {set({status: 'error', message: `${undone(version)} Check by hand to try it again.`}); return state;}
   if (found.action === 'code') {
    set({status: 'downloading', small: true, version, percent: 0});
    installCode(found.manifest);
    return state;
   }
   // Without app-update.json only the installed program's version can be compared.
   if (found.action === 'unknown' && o.currentVersion !== o.installedVersion) {set({status: 'error', message: friendly('404')}); return state;}
   if (!o.updater) {set({status: 'error', message: `Version ${version || 'newer'} needs the full download.`}); return state;}
  }
  try {await o.updater.checkForUpdates();} catch (error) {set({status: 'error', message: friendly(error)});}
  return state;
 }

 async function installCode(manifest) {
  try {
   await o.codeUpdates.download(manifest, percent => {
    const whole = Math.min(100, Math.floor(percent));
    if (whole !== state.percent) set({percent: whole});
   });
  } catch (error) {
   // Nothing was put in place; the next check tries again.
   set({status: 'error', message: friendly(error)});
   return;
  }
  set({status: 'ready', percent: 100});
  prompt().catch(() => {});
 }

 function openDownload() {
  o.openUrl(state.version ? downloadUrl(state.version, o.platform, o.arch, o.portable) : RELEASES);
 }

 function installNow() {
  if (state.status !== 'ready') return false;
  // Never in the middle of saving: offered again when that ends.
  if (o.isBusy()) {promptedFor = null; promptWaiting = true; return false;}
  // Give dialogs a moment to close before the app quits.
  setTimeout(() => state.small ? o.restart() : o.quitAndInstall(), 300);
  return true;
 }

 function start(delayMs = 8000) {
  if (!o.updater && !o.codeUpdates) {o.publish(state); return;}
  if (o.updater) wire();
  o.publish(state);
  setTimeout(() => {if (o.autoCheck()) check(false);}, delayMs);
  timer = setInterval(() => {if (o.autoCheck()) check(false);}, RECHECK_MS);
  if (timer.unref) timer.unref();
 }

 // Called when saving ends, so a prompt held back during the run shows now.
 function idle() {if (promptWaiting) prompt().catch(() => {});}

 return {start, check, idle, installNow, openDownload, state: () => state, isManual: () => manual};
}

module.exports = {createUpdateManager, downloadUrl, OWNER, REPO, RELEASES};
