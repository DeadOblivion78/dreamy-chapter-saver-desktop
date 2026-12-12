'use strict';
// The run controller: the desktop counterpart of the companion's background
// script and content script. It decides which chapter is current, waits for the
// page to be complete, asks the page to export, and moves on.
//
// What it keeps from the extension, on purpose:
//  - text, every displayed image decoded, and the content signature unchanged
//    for 700 ms before a chapter is captured, then a second check right before
//  - a missing or undecodable image stops the run instead of producing a book
//    with a hole in it
//  - one EPUB per chapter, one export at a time, in ascending order
//  - the same selection modes, the same stop rules, the same progress record
const {randomUUID} = require('node:crypto');
const DreamySelection = require('./selection.js');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const live = run => run && run.status === 'running';
const SETTLE_MS = 700;
const READY_LIMIT_MS = 120000;

class Cancelled extends Error {}

function describeDroppedImages(dropped) {
 if (!Array.isArray(dropped) || dropped.length === 0) return null;
 const count = dropped.length;
 const noun = count === 1 ? '1 image' : count + ' images';
 const blocked = dropped.filter(image => !image || image.reason !== 'type').length;
 const why = blocked === count ? ' The image server did not allow the download.' :
  blocked > 0 ? ' Some were not allowed by the image server, the rest are in a format this app cannot store.' :
  ' They are in a format this app cannot store.';
 return noun + ' could not be downloaded and ' + (count === 1 ? 'was' : 'were') +
  ' left out of the chapter.' + why + ' Everything else on the page was saved.';
}

// host supplies everything that touches Electron:
//   readerUrl(), primarySlot(), newSlot(), disposeSlot(slot), front(slot),
//   load(slot, url), rpc(slot, method, args), exportChapter(slot, options),
//   publish(run), ended(run)
function createRunner(host) {
 let run = null;
 let ctx = null;

 function publish() {
  if (run) run.updatedAt = Date.now();
  host.publish(run ? JSON.parse(JSON.stringify(run)) : null);
 }

 function current() {
  return run ? JSON.parse(JSON.stringify(run)) : null;
 }

 async function start(m) {
  if (live(run)) throw Error('A run is already active. Stop it before starting another.');
  if (!Number.isFinite(m.loadDelay) || m.loadDelay < 0 || m.loadDelay > 3 ||
      !Number.isFinite(m.saveDelay) || m.saveDelay < 0 || m.saveDelay > 2) {
   throw Error('Choose an extra loading delay of 0–3 seconds and an extra after-export delay of 0–2 seconds.');
  }
  if (m.webp !== undefined && typeof m.webp !== 'boolean') throw Error('Choose whether to convert images to WebP.');
  if (!['standard', 'fast', 'turbo'].includes(m.speed || 'standard')) throw Error('Choose Standard, Fast or Turbo.');
  const startedAt = Date.now();
  const info = DreamySelection.chapterFromUrl(host.readerUrl());
  if (!info) throw Error('Open a numbered Dreamy Translations chapter first.');
  const selection = DreamySelection.parse(m, info.number);
  const chapters = selection.chapters;
  const first = chapters ? chapters[0] : selection.first;
  const last = chapters ? chapters[chapters.length - 1] : null;
  const total = chapters ? chapters.length : null;
  const primary = host.primarySlot();
  try {
   await host.rpc(primary, 'ping', [], 5000);
  } catch {
   throw Error('Could not prepare this chapter. Wait for it to finish loading, then try again.');
  }
  const target = new URL(info.url);
  if (first !== info.number) {
   target.pathname = `/novel/${info.novel}/chapter/${first}`;
   target.search = '';
   target.hash = '';
  }
  run = {
   startedAt, fast: ['fast', 'turbo'].includes(m.speed), turbo: m.speed === 'turbo',
   id: randomUUID(), novel: info.novel, start: first, last, current: first, chapters,
   selectionMode: selection.mode, selectionLabel: selection.label, expectedUrl: target.href,
   total, saved: 0, files: [], totalBytes: 0, loadDelay: m.loadDelay, saveDelay: m.saveDelay,
   webp: m.webp ?? true, status: 'running', phase: 'loading',
   message: first === info.number ? 'Waiting for chapter content…' : `Opening starting chapter ${first}…`,
   chapterStartedAt: Date.now(), updatedAt: Date.now()
  };
  ctx = {id: run.id, stopped: false, startPage: info.url};
  publish();
  execute(ctx).catch(error => console.error(error));
  return {run: current()};
 }

 function stop(id) {
  if (!live(run) || (id && id !== run.id)) return {run: current()};
  halt('Stopped. An export already underway may still finish.');
  return {run: current()};
 }

 function halt(message) {
  ctx.stopped = true;
  run.status = 'stopped';
  run.message = message;
  run.finishedAt ??= Date.now();
  publish();
 }

 // The chapter page was changed by the user while a run was active.
 function pageNavigated(slot, url) {
  if (!live(run) || !ctx || slot !== ctx.foreground) return;
  const normalize = value => {
   try {return new URL(value).pathname.replace(/\/$/, '');} catch {return value;}
  };
  if (normalize(url) === normalize(run.expectedUrl)) return;
  halt('Stopped because the chapter page was navigated or reloaded.');
 }

 function pageGone(slot) {
  if (!live(run) || !ctx || slot !== ctx.foreground) return;
  halt('Stopped because the chapter page was closed.');
 }

 async function execute(myCtx) {
  try {
   await pipeline(myCtx);
  } catch (error) {
   if (!myCtx.stopped && !(error instanceof Cancelled) && live(run)) {
    run.status = 'error';
    run.message = String(error && error.message || error).slice(0, 600);
   }
  } finally {
   try {await cleanup(myCtx);} catch (error) {console.error(error);}
   if (live(run) && run.id === myCtx.id) {
    run.status = 'complete';
    run.message = `Finished: ${run.saved} chapter${run.saved === 1 ? '' : 's'} exported.`;
   }
   run.finishedAt ??= Date.now();
   publish();
   host.ended(current());
  }
 }

 // Keep one visible page; close the preloading ones. After a "current + last"
 // run that stopped at a locked chapter, go back to the last chapter saved.
 async function cleanup(myCtx) {
  const keep = myCtx.foreground || host.primarySlot();
  host.setPrimary(keep);
  for (const slot of myCtx.slots || []) if (slot !== keep) host.disposeSlot(slot);
  keep.busy = false;
  host.front(keep);
  if (run.status === 'complete' && run.selectionMode === 'current-last' && run.lastSavedUrl &&
      keep.url !== run.lastSavedUrl) {
   run.expectedUrl = run.lastSavedUrl;
   keep.url = run.lastSavedUrl;
   host.load(keep, run.lastSavedUrl, {quiet: true}).catch(() => {});
  }
 }

 function check(myCtx) {
  if (myCtx.stopped) throw new Cancelled();
 }

 async function pipeline(myCtx) {
  const depth = run.turbo ? 2 : run.fast ? 1 : 0;
  const open = run.selectionMode === 'current-last';
  const chapterAt = index => run.chapters ? run.chapters[index] : run.start + index;
  const has = index => run.chapters ? index < run.chapters.length : Number.isSafeInteger(run.start + index);
  const urlOf = number => `https://dreamy-translations.com/novel/${run.novel}/chapter/${number}`;
  const primary = host.primarySlot();
  const slots = myCtx.slots = [primary];
  const prepared = new Map();
  let exporting = 0;

  const freeSlot = () => {
   let slot = slots.find(candidate => !candidate.busy);
   if (!slot && slots.length < depth + 1) {
    slot = host.newSlot();
    slots.push(slot);
   }
   return slot;
  };

  // Loads one chapter in a slot and waits until its content is complete. Runs
  // for upcoming chapters while the current one is being exported.
  function prepare(index, slot, alreadyThere) {
   const entry = {index, slot, number: chapterAt(index), url: urlOf(chapterAt(index)), startedAt: Date.now(),
    deadlineFrom: Date.now(), chainOk: false, notified: false};
   slot.busy = true;
   slot.chapterIndex = index;
   entry.promise = (async () => {
    if (!alreadyThere) await host.load(slot, entry.url);
    check(myCtx);
    return waitUntilReady(entry, SETTLE_MS);
   })();
   entry.promise.catch(() => {});
   prepared.set(index, entry);
   return entry;
  }

  // Preload up to `depth` chapters beyond the one being exported. With "current
  // + last" the end is unknown, so each chapter is only followed once its own
  // text is ready and it is not the last one.
  function fill() {
   if (!depth || myCtx.stopped) return;
   for (let index = exporting + 1; index <= exporting + depth; index++) {
    if (prepared.has(index) || !has(index)) continue;
    if (open && !prepared.get(index - 1)?.chainOk) break;
    const slot = freeSlot();
    if (!slot) break;
    prepare(index, slot, false);
   }
  }

  async function waitUntilReady(entry, settleMs) {
   let signature = '', stableSince = 0, lastStatus = 0;
   for (;;) {
    check(myCtx);
    const assets = await host.rpc(entry.slot, 'inspect', [], 15000);
    check(myCtx);
    if (assets.unavailable) return {unavailable: assets.unavailable};
    if (assets.error) throw Error(assets.error);
    if (assets.signature !== signature) {
     signature = assets.signature;
     stableSince = Date.now();
    }
    if (assets.textReady && !entry.notified && settleMs > 0) {
     entry.notified = true;
     if (open) {
      const last = await host.rpc(entry.slot, 'isLastChapter', [], 15000);
      entry.chainOk = !last;
      if (entry.chainOk) fill();
     }
    }
    if (assets.ready && Date.now() - stableSince >= settleMs) return {ready: true};
    if (Date.now() > entry.deadlineFrom + READY_LIMIT_MS) {
     throw Error(`Text and images did not finish loading within two minutes (${assets.loaded}/${assets.total} images ready). Check the page and try again.`);
    }
    if (entry.index === exporting && Date.now() - lastStatus >= 1000) {
     lastStatus = Date.now();
     const left = Math.max(0, Math.ceil((entry.deadlineFrom + READY_LIMIT_MS - Date.now()) / 1000));
     const message = !assets.textReady ? `Waiting for chapter text (${left} seconds left)…` :
      assets.loaded < assets.total ? `Waiting for images (${assets.loaded}/${assets.total} loaded · ${left} seconds left)…` :
      'Text and images loaded. Waiting for the page to settle…';
     if (live(run) && run.phase === 'loading' && run.message !== message) {
      run.message = message;
      publish();
     }
    }
    await sleep(200);
   }
  }

  function finishAtUnavailable(reason) {
   const issue = reason === 'locked' ? 'is locked' : 'was not found';
   const boundary = `Chapter ${run.current} ${issue}.`;
   if (run.selectionMode !== 'current-last' || !run.saved) {
    run.status = 'error';
    run.message = `${boundary} ${run.saved ? 'Export stopped.' : 'No chapters saved.'}`;
    return;
   }
   run.status = 'complete';
   run.message = `${boundary} Last chapter saved: ${run.last}.`;
  }

  for (let index = 0; has(index); index++) {
   check(myCtx);
   exporting = index;
   run.current = chapterAt(index);
   run.expectedUrl = urlOf(run.current);
   run.phase = 'loading';
   run.chapterStartedAt = Date.now();
   delete run.jobId;

   let entry = prepared.get(index);
   if (!entry) {
    const first = index === 0;
    const slot = first ? primary : freeSlot();
    entry = prepare(index, slot, first && myCtx.startPage === run.expectedUrl);
    run.message = first && myCtx.startPage === run.expectedUrl ? 'Waiting for chapter content…' :
     first ? `Opening starting chapter ${run.current}…` : `Loading chapter ${run.current}…`;
   } else {
    entry.deadlineFrom = Date.now();
    run.message = 'Waiting for chapter content…';
   }
   const slot = entry.slot;
   myCtx.foreground = slot;
   host.front(slot);
   publish();
   fill();

   let result = await entry.promise;
   check(myCtx);
   if (result.unavailable) {
    finishAtUnavailable(result.unavailable);
    return;
   }

   if (run.loadDelay > 0) {
    run.message = `Text and images ready. Waiting ${run.loadDelay} seconds before saving…`;
    publish();
    const until = Date.now() + run.loadDelay * 1000;
    while (Date.now() < until) {
     check(myCtx);
     await sleep(100);
    }
   }
   // Images added or changed during the delay, and a last look before capture.
   result = await waitUntilReady(entry, 0);
   check(myCtx);
   if (result.unavailable) {
    finishAtUnavailable(result.unavailable);
    return;
   }

   run.phase = 'saving';
   run.message = run.webp ? `Exporting chapter ${run.current} with WebP images…` : `Exporting chapter ${run.current}…`;
   run.captureStartedAt = Date.now();
   publish();
   const file = await host.exportChapter(slot, {
    chapter: run.current, webp: run.webp === true,
    onJob: jobId => { run.jobId = jobId; }
   });
   const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
   const sizeBytes = count(file.sizeBytes);
   run.files.push({
    durationMs: Math.max(0, Date.now() - run.chapterStartedAt),
    chapter: run.current, filename: typeof file.filename === 'string' ? file.filename : null,
    path: file.path || null, sizeBytes, wordCount: count(file.wordCount), imageCount: count(file.imageCount)
   });
   run.totalBytes += sizeBytes ?? 0;
   run.lastSavedUrl = run.expectedUrl;
   if (open) run.last = run.current;
   run.saved++;
   if (myCtx.stopped) return;

   run.phase = 'settling';
   run.message = run.saveDelay > 0 ? `Chapter ${run.current} exported. Waiting before continuing…` : `Chapter ${run.current} exported. Continuing…`;
   publish();
   const until = Date.now() + run.saveDelay * 1000;
   while (Date.now() < until) {
    check(myCtx);
    await sleep(100);
   }
   check(myCtx);
   const lastChapter = open && await host.rpc(slot, 'isLastChapter', [], 15000);
   slot.busy = false;
   prepared.delete(index);
   if (lastChapter) {
    run.status = 'complete';
    run.message = `No next chapter. Last chapter saved: ${run.current}.`;
    return;
   }
   if ((run.total !== null && run.saved >= run.total) || run.current === Number.MAX_SAFE_INTEGER) {
    run.status = 'complete';
    run.message = `Finished: ${run.saved} chapter${run.saved === 1 ? '' : 's'} exported.`;
    return;
   }
  }
  if (live(run)) {
   run.status = 'complete';
   run.message = `Finished: ${run.saved} chapter${run.saved === 1 ? '' : 's'} exported.`;
  }
 }

 return {start, stop, current, pageNavigated, pageGone, describeDroppedImages};
}

module.exports = {createRunner, describeDroppedImages, Cancelled};
