'use strict';
// Starts the app's own code (main.js).
//
// An update normally replaces only that code, not the Electron program around
// it. The newer code sits as one .asar file in <user data>/app-code, and this
// file decides on every start which code runs: the newest downloaded one that
// is intact and fits this program, or else the one that was installed.
//
// New code is on trial until it has shown a working window (confirm). If it
// throws, hangs or keeps dying before that, it is set aside and the app starts
// again with the code that worked before.
//
// This file belongs to the installed program and such an update cannot replace
// it. Its contents are part of the "shell" id below, so any edit here makes
// that release go out through the full installer instead. Keep it small.
const {app} = require('electron');
const path = require('node:path');
const {createHash} = require('node:crypto');
// Electron's normal fs treats an .asar file as a folder; this one does not.
const fs = require('original-fs');

const TEST = process.env.DREAMY_TEST === '1';
if (TEST && process.env.DREAMY_TEST_USERDATA) app.setPath('userData', process.env.DREAMY_TEST_USERDATA);

const MAX_TRIES = 3;
const TRIAL_MS = (TEST && Number(process.env.DREAMY_TEST_TRIAL_MS)) || 45000;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

// What downloaded code must fit: this Electron and this file. The same rule is
// in scripts/code-package.js.
const ownSource = require('node:fs').readFileSync(__filename, 'utf8').replace(/\r\n/g, '\n');
const shell = `${process.versions.electron}-${createHash('sha256').update(ownSource).digest('hex').slice(0, 16)}`;
const bundled = require('./package.json').version;

const dir = path.join(app.getPath('userData'), 'app-code');
const stateFile = path.join(dir, 'state.json');
const codeFile = version => path.join(dir, `${version}.asar`);
const sha512 = data => createHash('sha512').update(data).digest('hex');

function newer(a, b) {
 const [x, y] = [a, b].map(v => v.split('.').map(Number));
 for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
 return false;
}

// {active, previous: {version, shell, sha512, ok, tries} | null, bad: [version], failed: version | null}
let state = {active: null, previous: null, bad: [], failed: null};
try {
 const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
 const entry = e => e && VERSION.test(e.version) ? {version: e.version, shell: String(e.shell), sha512: String(e.sha512), ok: e.ok === true, tries: Number(e.tries) || 0} : null;
 state = {active: entry(saved.active), previous: entry(saved.previous), bad: (Array.isArray(saved.bad) ? saved.bad : []).filter(v => VERSION.test(v)).slice(-20), failed: VERSION.test(saved.failed) ? saved.failed : null};
} catch {}

// The file is complete on disk under another name before it takes its place.
function writeFile(file, data) {
 fs.mkdirSync(dir, {recursive: true});
 const temp = `${file}.${process.pid}.tmp`;
 const handle = fs.openSync(temp, 'w');
 try {fs.writeFileSync(handle, data); fs.fsyncSync(handle);} finally {fs.closeSync(handle);}
 fs.renameSync(temp, file);
}
const save = () => writeFile(stateFile, JSON.stringify(state, null, 1));

function usable(entry) {
 if (!entry || entry.shell !== shell || !newer(entry.version, bundled)) return false;
 try {return sha512(fs.readFileSync(codeFile(entry.version))) === entry.sha512;} catch {return false;}
}
function setAside() {
 const {version} = state.active;
 state = {active: state.previous, previous: null, bad: [...state.bad.filter(v => v !== version), version], failed: version};
}

function pick() {
 const before = JSON.stringify(state);
 if (state.active && !state.active.ok && state.active.tries >= MAX_TRIES) setAside();
 if (!usable(state.active)) state = {...state, active: usable(state.previous) ? state.previous : null, previous: null};
 if (state.active && !state.active.ok) state.active.tries++;
 if (JSON.stringify(state) !== before) {
  // Tries are counted before the code runs. If that cannot be written down,
  // code on trial does not run.
  try {save();} catch {if (!state.active || !state.active.ok) return null;}
 }
 if (!state.active) return null;
 return state.active.version;
}

// `npm start` always runs the source it was started from.
const running = app.isPackaged || TEST ? pick() : null;
let onTrial = !!running && !state.active.ok;

function relaunch() {
 // The portable .exe unpacks itself to a temporary folder that is removed when
 // the app ends, so it is the .exe itself that has to start again.
 const portable = process.env.PORTABLE_EXECUTABLE_FILE;
 app.relaunch(portable ? {execPath: portable} : {});
}
// Returns false when there is nothing to go back from.
function fail(error) {
 if (!onTrial) return false;
 onTrial = false;
 console.error(`Version ${running} did not start:`, error);
 if (state.active && state.active.version === running) {
  setAside();
  try {save();} catch {}
 }
 relaunch();
 app.exit(1);
 return true;
}
const crashed = error => fail(error);

globalThis.dreamyBoot = {
 shell,
 bundled,
 /** Version of the code that did not start and was set aside, until the next one works. */
 failed: () => state.failed,
 isBad: version => state.bad.includes(version),
 newer,
 relaunch,
 fail,
 /** The running code works: keep it, and drop files that are no longer needed. */
 confirm() {
  if (onTrial) {
   onTrial = false;
   clearTimeout(trial);
   process.removeListener('uncaughtException', crashed);
   if (state.active && state.active.version === running) {
    state.active.ok = true;
    state.previous = null;
    state.failed = null;
   }
   try {save();} catch (error) {console.error(error);}
  }
  const keep = new Set(['state.json', ...[state.active, state.previous, running && {version: running}].filter(Boolean).map(e => `${e.version}.asar`)]);
  try {
   for (const name of fs.readdirSync(dir)) if (!keep.has(name)) try {fs.unlinkSync(path.join(dir, name));} catch {}
  } catch {}
 },
 /** Puts checked code in place; it runs from the next start on. */
 stage(version, data, hash) {
  if (!VERSION.test(version) || !newer(version, running || bundled)) throw Error(`Version ${version} is not newer.`);
  if (sha512(data) !== hash) throw Error('The downloaded update is damaged.');
  writeFile(codeFile(version), data);
  const before = state;
  state = {
   active: {version, shell, sha512: hash, ok: false, tries: 0},
   previous: running && state.active && state.active.version === running && state.active.ok ? state.active : null,
   bad: state.bad.filter(v => v !== version), failed: null
  };
  try {save();} catch (error) {state = before; throw error;}
 }
};

let trial = null;
if (onTrial) {
 trial = setTimeout(() => fail(Error('No working window in time.')), TRIAL_MS);
 process.on('uncaughtException', crashed);
}
if (running) {
 try {
  require(path.join(codeFile(running), 'main.js'));
 } catch (error) {
  if (!fail(error)) throw error;
 }
} else {
 require('./main.js');
}
