'use strict';
// The run controller. It hands chapters to a pool of pages that load, check
// and export chapters at the same time, and records the results in chapter
// order.
//
// What it keeps from the extension, on purpose:
//  - text, every displayed image decoded, and the content signature unchanged
//    for 700 ms before a chapter is captured, then a second check right before
//  - a missing or undecodable image stops the run instead of producing a book
//    with a hole in it
//  - one EPUB per chapter, the same selection modes and stop rules
//
// What is new: up to eight chapters are worked on at once, each in its own
// page, and their EPUBs are built and written in parallel. In "Current chapter
// + last" a chapter is only exported once every chapter before it is known to
// be available, so a locked or missing chapter still ends the run cleanly.
const {randomUUID} = require('node:crypto');
const DreamySelection = require('./selection.js');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const live = run => run && run.status === 'running';
const SETTLE_MS = 700;
const POLL_MS = 100;
const READY_LIMIT_MS = 120000;
const MAX_PARALLEL = 8;
const SPEEDS = {standard: 1, fast: 2, turbo: 3};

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

function parallelOf(m) {
 if (m.parallel !== undefined) {
  if (!Number.isSafeInteger(m.parallel) || m.parallel < 1 || m.parallel > MAX_PARALLEL) {
   throw Error(`Choose 1 to ${MAX_PARALLEL} chapters at once.`);
  }
  return m.parallel;
 }
 const speed = m.speed || 'standard';
 if (!Object.hasOwn(SPEEDS, speed)) throw Error('Choose how many chapters to work on at once.');
 return SPEEDS[speed];
}

// host supplies everything that touches Electron:
//   readerUrl(), primarySlot(), setPrimary(slot), newSlot(), disposeSlot(slot),
//   front(slot), load(slot, url, options), rpc(slot, method, args, timeout),
//   exportChapter(slot, options), runSlots(slots), publish(run), ended(run)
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
  const parallel = parallelOf(m);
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
   startedAt, parallel, id: randomUUID(), novel: info.novel, start: first, last, current: first, chapters,
   selectionMode: selection.mode, selectionLabel: selection.label, expectedUrl: target.href,
   total, saved: 0, files: [], totalBytes: 0, loadDelay: m.loadDelay, saveDelay: m.saveDelay,
   webp: m.webp ?? true, status: 'running', phase: 'loading', working: [],
   message: first === info.number ? 'Waiting for chapter content…' : `Opening starting chapter ${first}…`,
   chapterStartedAt: Date.now(), updatedAt: Date.now()
  };
  ctx = {id: run.id, stopped: false, startPage: info.url, slots: [primary]};
  publish();
  execute(ctx).catch(error => console.error(error));
  return {run: current()};
 }

 function stop(id) {
  if (!live(run) || (id && id !== run.id)) return {run: current()};
  halt('Stopped. Exports already underway may still finish.');
  return {run: current()};
 }

 function halt(message) {
  ctx.stopped = true;
  run.status = 'stopped';
  run.message = message;
  run.finishedAt ??= Date.now();
  publish();
 }

 // A page the user can see was changed by hand while a run was active.
 function pageNavigated(slot, url) {
  if (!live(run) || !ctx || slot !== ctx.foreground || !slot.expectedUrl) return;
  const normalize = value => {
   try {return new URL(value).pathname.replace(/\/$/, '');} catch {return value;}
  };
  if (normalize(url) === normalize(slot.expectedUrl)) return;
  halt('Stopped because the chapter page was navigated or reloaded.');
 }

 function pageGone(slot) {
  if (!live(run) || !ctx || !ctx.slots.includes(slot)) return;
  halt('Stopped because a chapter page was closed.');
 }

 async function execute(myCtx) {
  try {
   await pipeline(myCtx);
  } catch (error) {
   if (!(error instanceof Cancelled) && live(run)) {
    run.status = 'error';
    run.message = String(error && error.message || error).slice(0, 600);
   }
  } finally {
   myCtx.stopped = true;
   try {await cleanup(myCtx);} catch (error) {console.error(error);}
   if (live(run) && run.id === myCtx.id) {
    run.status = 'complete';
    run.message = `Finished: ${run.saved} chapter${run.saved === 1 ? '' : 's'} exported.`;
   }
   run.working = [];
   // What was adjusted along the way is said whichever way the run ended.
   const skipped = new Map();
   for (const file of run.files) for (const title of file.skippedStyles || []) skipped.set(title, (skipped.get(title) || 0) + 1);
   if (skipped.size) {
    run.message += ` Style rules left off to keep the chapter text: ${[...skipped].map(([title, n]) => `${title} (${n})`).join(', ')}.`;
   }
   const notes = run.files.flatMap(file => file.notes || []);
   if (notes.length) {
    run.message += ` ${notes.length} chapter${notes.length === 1 ? '' : 's'} needed a second capture to keep the text. ${notes[0]}`;
   }
   run.finishedAt ??= Date.now();
   publish();
   host.ended(current());
  }
 }

 // Keep one visible page and close the rest. Show the last chapter saved.
 async function cleanup(myCtx) {
  await Promise.allSettled(myCtx.workers || []);
  host.runSlots([]);
  const keep = myCtx.foreground || host.primarySlot();
  host.setPrimary(keep);
  for (const slot of myCtx.slots) if (slot !== keep) host.disposeSlot(slot);
  keep.busy = false;
  keep.expectedUrl = '';
  host.front(keep);
  if (run.lastSavedUrl && keep.url !== run.lastSavedUrl) {
   keep.url = run.lastSavedUrl;
   host.load(keep, run.lastSavedUrl, {quiet: true}).catch(() => {});
  }
 }

 function check(myCtx) {
  if (myCtx.stopped) throw new Cancelled();
 }

 async function pipeline(myCtx) {
  const open = run.selectionMode === 'current-last';
  const chapterAt = index => run.chapters ? run.chapters[index] : run.start + index;
  const exists = index => run.chapters ? index < run.chapters.length : Number.isSafeInteger(run.start + index);
  const urlOf = number => `https://dreamy-translations.com/novel/${run.novel}/chapter/${number}`;
  const primary = host.primarySlot();

  // Everything known about each chapter index.
  const states = new Map();
  const stateOf = index => {
   if (!states.has(index)) {
    let resolve;
    const available = new Promise(r => {resolve = r;});
    states.set(index, {index, number: chapterAt(index), available, setAvailable: resolve, decided: false});
   }
   return states.get(index);
  };
  const decide = (index, value) => {
   const state = stateOf(index);
   if (state.decided) return;
   state.decided = true;
   state.setAvailable(value);
  };
  // In "current + last" the end is unknown until a page says so.
  let endIndex = Infinity;
  let stopReason = null;
  let next = 0;
  const finished = new Map();
  let committed = 0;
  let failure = null;

  function capEnd(index, reason) {
   if (index < endIndex) {
    endIndex = index;
    stopReason = reason;
   }
   // Everything after the end will never be exported.
   for (const [i] of states) if (i > endIndex) decide(i, false);
  }

  function claim() {
   if (myCtx.stopped || failure) return null;
   const index = next;
   if (index > endIndex || !exists(index)) return null;
   if (!open && run.total !== null && index >= run.total) return null;
   next++;
   return index;
  }

  // Results go into the progress list in chapter order, whatever order the
  // pages finish in.
  function commit() {
   while (finished.has(committed)) {
    const result = finished.get(committed);
    finished.delete(committed);
    committed++;
    if (!result) continue;
    run.files.push(result);
    run.totalBytes += result.sizeBytes ?? 0;
    run.lastSavedUrl = urlOf(result.chapter);
    if (open) run.last = result.chapter;
    run.saved++;
   }
  }

  function showWorking() {
   const numbers = [...myCtx.active.keys()].sort((a, b) => a - b);
   run.working = numbers.map(index => chapterAt(index));
   const lowest = numbers[0];
   if (lowest !== undefined) {
    run.current = chapterAt(lowest);
    run.expectedUrl = urlOf(run.current);
    const slot = myCtx.active.get(lowest);
    if (slot !== myCtx.foreground) {
     myCtx.foreground = slot;
     host.front(slot);
    }
   }
   const saving = numbers.filter(index => myCtx.phase.get(index) === 'saving').map(chapterAt);
   const loading = numbers.filter(index => myCtx.phase.get(index) !== 'saving').map(chapterAt);
   run.phase = saving.length ? 'saving' : 'loading';
   const list = values => values.length > 4 ? `${values.slice(0, 4).join(', ')}…` : values.join(', ');
   if (numbers.length > 1) {
    const parts = [];
    if (saving.length) parts.push(`exporting ${list(saving)}`);
    if (loading.length) parts.push(`loading ${list(loading)}`);
    run.message = `Working on ${numbers.length} chapters: ${parts.join('; ')}…`;
   }
  }

  async function waitUntilReady(slot, index, settleMs, deadlineFrom) {
   let signature = '', stableSince = 0, lastStatus = 0, checkedLast = false;
   for (;;) {
    check(myCtx);
    const assets = await host.rpc(slot, 'inspect', [], 15000);
    check(myCtx);
    if (assets.unavailable) return {unavailable: assets.unavailable};
    if (assets.error) throw Error(assets.error);
    if (assets.hiddenContent) {
     // Make the page show the chapter it already holds (see main.js reveal).
     await host.reveal(slot);
    }
    if (assets.signature !== signature) {
     signature = assets.signature;
     stableSince = Date.now();
    }
    // The text is in: the chapter exists, so chapters after it may export.
    if (assets.textReady && !checkedLast && settleMs > 0) {
     checkedLast = true;
     if (open && await host.rpc(slot, 'isLastChapter', [], 15000)) capEnd(index, 'last');
     decide(index, true);
    }
    if (assets.ready && Date.now() - stableSince >= settleMs) return {ready: true};
    if (Date.now() > deadlineFrom + READY_LIMIT_MS) {
     throw Error(`Chapter ${chapterAt(index)}: text and images did not finish loading within two minutes (${assets.loaded}/${assets.total} images ready). Check the page and try again.`);
    }
    if (myCtx.active.size === 1 && Date.now() - lastStatus >= 1000) {
     lastStatus = Date.now();
     const left = Math.max(0, Math.ceil((deadlineFrom + READY_LIMIT_MS - Date.now()) / 1000));
     const message = !assets.textReady ? `Waiting for chapter ${chapterAt(index)} text (${left} seconds left)…` :
      assets.loaded < assets.total ? `Waiting for images (${assets.loaded}/${assets.total} loaded · ${left} seconds left)…` :
      'Text and images loaded. Waiting for the page to settle…';
     if (live(run) && run.message !== message) {
      run.message = message;
      publish();
     }
    }
    await sleep(POLL_MS);
   }
  }

  async function pause(seconds) {
   const until = Date.now() + seconds * 1000;
   while (Date.now() < until) {
    check(myCtx);
    await sleep(100);
   }
  }

  async function chapter(slot, index) {
   const number = chapterAt(index);
   const url = urlOf(number);
   const startedAt = Date.now();
   myCtx.active.set(index, slot);
   myCtx.phase.set(index, 'loading');
   stateOf(index);
   showWorking();
   publish();
   try {
    slot.expectedUrl = url;
    const alreadyThere = slot === primary && index === 0 && myCtx.startPage === url;
    if (!alreadyThere) await host.load(slot, url);
    check(myCtx);
    let result = await waitUntilReady(slot, index, SETTLE_MS, Date.now());
    if (result.ready && run.loadDelay > 0) await pause(run.loadDelay);
    // A last look before capture.
    if (result.ready) result = await waitUntilReady(slot, index, 0, Date.now());
    check(myCtx);
    if (result.unavailable) {
     decide(index, false);
     capEnd(index - 1, result.unavailable);
     return null;
    }
    // Only export once every earlier chapter is known to be there, so a
    // locked chapter in the middle ends the run where the extension would.
    for (let i = 0; i < index; i++) {
     if (!(await stateOf(i).available)) return null;
     check(myCtx);
    }
    if (index > endIndex) return null;
    myCtx.phase.set(index, 'saving');
    showWorking();
    publish();
    const file = await host.exportChapter(slot, {chapter: number, webp: run.webp === true});
    const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const done = {
     durationMs: Math.max(0, Date.now() - startedAt),
     chapter: number, filename: typeof file.filename === 'string' ? file.filename : null,
     path: file.path || null, sizeBytes: count(file.sizeBytes), wordCount: count(file.wordCount), imageCount: count(file.imageCount),
     skippedStyles: Array.isArray(file.skippedStyles) ? file.skippedStyles.slice(0, 20) : [],
     notes: Array.isArray(file.notes) ? file.notes.slice(0, 5).map(String) : []
    };
    if (run.saveDelay > 0 && !myCtx.stopped) await pause(run.saveDelay).catch(() => {});
    return done;
   } catch (error) {
    decide(index, false);
    throw error;
   } finally {
    myCtx.active.delete(index);
    myCtx.phase.delete(index);
   }
  }

  async function worker(slot) {
   for (;;) {
    const index = claim();
    if (index === null) return;
    let result = null;
    try {
     result = await chapter(slot, index);
    } catch (error) {
     if (!(error instanceof Cancelled) && !failure) {
      failure = error;
      myCtx.stopped = true;
     }
    }
    // Files already written are reported even after a stop.
    finished.set(index, result);
    commit();
    if (live(run)) {
     showWorking();
     publish();
    }
    if (failure || myCtx.stopped) return;
   }
  }

  myCtx.active = new Map();
  myCtx.phase = new Map();
  myCtx.foreground = primary;
  // Start the extra pages only when there is more than one chapter to do.
  const wanted = Math.min(run.parallel, run.total ?? run.parallel);
  for (let i = 1; i < wanted; i++) myCtx.slots.push(host.newSlot());
  host.runSlots(myCtx.slots);
  myCtx.workers = myCtx.slots.map(slot => worker(slot));
  await Promise.all(myCtx.workers);
  commit();

  if (failure) throw failure;
  if (!live(run)) return;
  if (stopReason === 'locked' || stopReason === 'missing') {
   const blocked = chapterAt(endIndex + 1);
   const boundary = `Chapter ${blocked} ${stopReason === 'locked' ? 'is locked' : 'was not found'}.`;
   if (!open || !run.saved) {
    run.status = 'error';
    run.message = `${boundary} ${run.saved ? `Export stopped after ${run.saved} chapter${run.saved === 1 ? '' : 's'}.` : 'No chapters saved.'}`;
    return;
   }
   run.status = 'complete';
   run.message = `${boundary} Last chapter saved: ${run.last}.`;
   return;
  }
  run.status = 'complete';
  run.message = stopReason === 'last' ? `No next chapter. Last chapter saved: ${run.last}.` :
   `Finished: ${run.saved} chapter${run.saved === 1 ? '' : 's'} exported.`;

 }

 return {start, stop, current, pageNavigated, pageGone, describeDroppedImages};
}

module.exports = {createRunner, describeDroppedImages, Cancelled, MAX_PARALLEL};
