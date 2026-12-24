'use strict';
// Spreads the EPUB work over the CPU's cores with worker threads.
const os = require('node:os');
const path = require('node:path');
const {Worker} = require('node:worker_threads');

// Three quarters of the CPU's threads (12 of 16), so the PC stays responsive.
function workerCount(threads = os.availableParallelism()) {
 return Math.min(16, Math.max(1, Math.floor(threads * 0.75)));
}

// Threads start when there is work for them and end after `idleMs` without any.
// A book that brings its thread down fails alone; the next one gets a new thread.
function createEpubPool({size = workerCount(), script = path.join(__dirname, 'epub-worker.js'), idleMs = 10000} = {}) {
 const queue = [];
 const threads = new Set();   // {worker, job}
 let idleTimer = null;
 let closed = false;

 function settle(thread, how, value) {
  const job = thread.job;
  thread.job = null;
  if (job) job[how](value);
 }
 function startThread() {
  const thread = {worker: new Worker(script), job: null};
  const lost = error => {
   if (!threads.delete(thread)) return;
   settle(thread, 'reject', error);
   thread.worker.terminate();
   next();
  };
  thread.worker.on('message', message => {
   if ('error' in message) settle(thread, 'reject', Error(message.error));
   else settle(thread, 'resolve', message.value);
   next();
  });
  thread.worker.on('messageerror', lost);
  thread.worker.on('error', lost);
  thread.worker.on('exit', () => lost(Error('This book stopped the EPUB worker.')));
  threads.add(thread);
  return thread;
 }
 function next() {
  clearTimeout(idleTimer);
  while (queue.length && !closed) {
   let thread = [...threads].find(item => !item.job);
   if (!thread && threads.size >= size) return;
   const job = queue.shift();
   try {
    thread = thread || startThread();
    thread.job = job;
    thread.worker.postMessage(job.message);
   } catch (error) {
    if (thread) thread.job = null;
    job.reject(error);
   }
  }
  if (threads.size && [...threads].every(item => !item.job)) idleTimer = setTimeout(stopThreads, idleMs);
 }
 function stopThreads() {
  clearTimeout(idleTimer);
  for (const thread of [...threads]) {
   threads.delete(thread);
   settle(thread, 'reject', Error('Stopped.'));
   thread.worker.terminate();
  }
 }
 const run = (kind, file, titles) => new Promise((resolve, reject) => {
  if (closed) {reject(Error('Stopped.')); return;}
  queue.push({message: {kind, file, titles}, resolve, reject});
  next();
 });
 return {
  size,
  threads: () => threads.size,
  plan: (file, titles) => run('plan', file, titles),
  build: (file, titles) => run('build', file, titles),
  close() {
   closed = true;
   for (const job of queue.splice(0)) job.reject(Error('Stopped.'));
   stopThreads();
  }
 };
}

// Starts work on several items at once but hands the results over one by one, in
// the order of `items`, so file names come out the same as with a single core.
// At most `ahead` items, holding at most `budget` bytes, are started and not yet
// handed over (one item always is, however big). `take(item, {value} or {error})`
// may return false to stop.
async function inOrder(items, {ahead, budget, sizeOf, start, take}) {
 const waiting = [];
 let index = 0, held = 0, upcoming = null;
 while (index < items.length || waiting.length) {
  while (index < items.length && waiting.length < ahead) {
   const item = items[index];
   if (upcoming === null) upcoming = await sizeOf(item);
   if (waiting.length && held + upcoming > budget) break;
   waiting.push({item, bytes: upcoming, outcome: start(item).then(value => ({value}), error => ({error}))});
   held += upcoming;
   upcoming = null;
   index++;
  }
  const first = waiting.shift();
  const outcome = await first.outcome;
  if (await take(first.item, outcome) === false) return;
  held -= first.bytes;
 }
}

module.exports = {createEpubPool, inOrder, workerCount};
