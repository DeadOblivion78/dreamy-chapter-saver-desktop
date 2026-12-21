'use strict';
// Self-updating from the public downloads repo's GitHub releases.
//
// Windows installer: new versions download in the background (only the parts
// that changed, using the .blockmap files) and install when you restart or
// quit. Mac and the Windows portable .exe cannot replace themselves without a
// paid code-signing certificate (Mac) or an installer (portable), so there the
// app only says a new version is ready and opens its download.
//
// The electron-updater object is passed in, so the logic can be tested with a
// fake one (test/updater.js).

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
 * @param {string} o.currentVersion
 * @param {string} o.platform       process.platform
 * @param {string} o.arch           process.arch
 * @param {boolean} o.portable      running the Windows portable .exe
 * @param {() => boolean} o.isBusy  true while chapters are being saved
 * @param {() => boolean} o.autoCheck  setting: check on launch and every few hours
 * @param {(state) => void} o.publish  send the state to the panel
 * @param {(question) => Promise<number>} o.ask  show a dialog; resolves with the button index
 * @param {(url) => void} o.openUrl
 * @param {() => void} o.quitAndInstall
 */
function createUpdateManager(o) {
 const selfInstall = o.platform === 'win32' && !o.portable;
 let state = {
  status: o.updater ? 'idle' : 'unavailable',
  current: o.currentVersion,
  version: null,
  percent: 0,
  message: o.updater ? '' : 'Updates work in the installed app.',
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
    detail: 'Restart now to use it, or keep working: it installs by itself when you quit.',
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
  u.on('checking-for-update', () => set({status: 'checking', message: ''}));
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
  if (/ENOTFOUND|ENETUNREACH|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET|net::/i.test(text)) return 'Could not reach GitHub. Check your connection.';
  // While Mac builds are paused, the newest release has no latest-mac.yml.
  if (/latest-mac\.yml/i.test(text)) return 'No Mac download for the newest version yet.';
  if (/404|Unable to find latest version|No published versions/i.test(text)) return 'No downloadable release found yet.';
  return text.split('\n')[0].slice(0, 200) || 'Update check failed.';
 }

 async function check(byHand) {
  if (!o.updater) return state;
  if (['checking', 'downloading'].includes(state.status)) return state;
  if (state.status === 'ready') {if (byHand) {promptedFor = null; prompt().catch(() => {});} return state;}
  manual = !!byHand;
  if (byHand) promptedFor = null;
  try {await o.updater.checkForUpdates();} catch (error) {set({status: 'error', message: friendly(error)});}
  return state;
 }

 function openDownload() {
  o.openUrl(state.version ? downloadUrl(state.version, o.platform, o.arch, o.portable) : RELEASES);
 }

 function installNow() {
  if (state.status !== 'ready') return false;
  // Give dialogs a moment to close before the app quits.
  setTimeout(() => o.quitAndInstall(), 300);
  return true;
 }

 function start(delayMs = 8000) {
  if (!o.updater) {o.publish(state); return;}
  wire();
  o.publish(state);
  setTimeout(() => {if (o.autoCheck()) check(false);}, delayMs);
  timer = setInterval(() => {if (o.autoCheck()) check(false);}, RECHECK_MS);
  if (timer.unref) timer.unref();
 }

 // Called when a saving run ends, so a prompt held back during the run shows now.
 function idle() {if (promptWaiting) prompt().catch(() => {});}

 return {start, check, idle, installNow, openDownload, state: () => state, isManual: () => manual};
}

module.exports = {createUpdateManager, downloadUrl, OWNER, REPO, RELEASES};
