'use strict';
// Runs in a worker thread (see epub-pool.js): opens one EPUB at a time, works
// out or builds its new version and hands the result back. It only reads files;
// all writing stays in the main process.
const {parentPort} = require('node:worker_threads');

// JSZip pauses between steps with timeouts of 0 or 1 ms. Each one costs at least
// a millisecond, and they add up to more than the work itself. This thread has
// no window to keep responsive, so it carries on at once instead. Set before
// JSZip is loaded.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) => ms > 1 ? realSetTimeout(callback, ms, ...args) : setImmediate(callback, ...args);

const EpubTitles = require('./epub-titles.js');

parentPort.on('message', async ({kind, file, titles}) => {
 try {
  if (kind === 'plan') {
   parentPort.postMessage({value: await EpubTitles.plan(file, titles)});
   return;
  }
  const built = await EpubTitles.build(file, titles);
  // A copy with memory of its own, so it can be moved to the main process.
  const bytes = built.buffer && new Uint8Array(built.buffer);
  parentPort.postMessage({value: {fileName: built.fileName, buffer: bytes}}, bytes ? [bytes.buffer] : []);
 } catch (error) {
  parentPort.postMessage({error: String(error && error.message || error)});
 }
});
