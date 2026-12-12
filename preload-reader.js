'use strict';
// Preload for the Dreamy Translations pages. It runs in an isolated world, the
// same arrangement as an extension content script: it can read and measure the
// page, and the page cannot reach it.
const {ipcRenderer} = require('electron');

if (window.top === window && location.origin === 'https://dreamy-translations.com') {
 let runActive = false;
 const listeners = [];

 // The Save as eBook scripts were written for a Chrome extension. This is the
 // small part of the extension API they touch, answered locally. Nothing is
 // stored: every export builds one chapter and keeps nothing between runs.
 const defaults = {
  'get include style': {includeStyle: false},
  'get title': {title: ''},
  'get uuid': {uuid: null},
  'get book css': {css: ''},
  'get book metadata': {metadata: null},
  'get': {allPages: []},
  'get style library': {library: null, catalog: null},
  'get style snapshot': {snapshot: null}
 };
 globalThis.chrome = {
  __listeners: listeners,
  runtime: {
   lastError: undefined,
   id: 'dreamy-desktop',
   getURL: path => path,
   getManifest: () => ({version: ipcRenderer.sendSync('app-version')}),
   onMessage: {addListener: fn => { listeners.push(fn); }},
   sendMessage(message, callback) {
    const type = message && message.type;
    if (type === 'job-heartbeat') ipcRenderer.send('reader-heartbeat', {jobId: message.jobId});
    else if (type === 'done') ipcRenderer.send('reader-done', {jobId: message.jobId, error: message.error, file: message.file});
    const reply = Object.prototype.hasOwnProperty.call(defaults, type) ? defaults[type] : {ok: true};
    if (typeof callback === 'function') setTimeout(() => callback(reply), 0);
   }
  },
  storage: {
   local: {get: (key, callback) => { if (typeof callback === 'function') callback({}); }},
   session: {get: (key, callback) => { if (typeof callback === 'function') callback({}); }}
  }
 };

 const loaded = new Promise(resolve => {
  const load = () => {
   try {
    // Indirect eval runs in this world's global scope, like a content script.
    (0, eval)(ipcRenderer.sendSync('reader-scripts'));
   } catch (error) {
    console.error('Dreamy Chapter Saver could not prepare this page:', error);
    ipcRenderer.send('reader-error', String(error && error.stack || error));
   }
   resolve();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load, {once: true});
  else load();
 });

 ipcRenderer.on('rpc', async (_event, {id, method, args}) => {
  try {
   await loaded;
   const handler = globalThis.__dreamyRpc && globalThis.__dreamyRpc[method];
   if (typeof handler !== 'function') throw Error('The page is not ready for exporting.');
   const result = await handler(...(args || []));
   ipcRenderer.send('rpc-reply', {id, result});
  } catch (error) {
   ipcRenderer.send('rpc-reply', {id, error: String(error && error.message || error)});
  }
 });
 ipcRenderer.on('run-active', (_event, active) => { runActive = !!active; });

 // Escape stops a running export from the chapter page, as it did in the
 // extension; when nothing is running it is left alone for the site.
 window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat || !runActive) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  ipcRenderer.send('reader-escape');
 }, true);

 ipcRenderer.send('reader-hello', {url: location.href});
}
