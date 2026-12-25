'use strict';
// Small updates: only the app's own code (about half a megabyte) instead of the whole
// program. Each release in the public downloads repo carries
//   app-update.json                               what the newest version is
//   Dreamy-Chapter-Saver-<version>-code.asar.gz   its code
// both written by scripts/code-package.js. boot.js stores the code and decides
// which version runs.
//
// app-update.json comes over HTTPS from that one repo, the same source the
// full installer updates trust, and holds the SHA-512 the code must match.
const {gunzip} = require('node:zlib');
const {promisify} = require('node:util');
const {createHash} = require('node:crypto');

const MAX_PACKAGE = 60 * 1024 * 1024;
const MAX_CODE = 200 * 1024 * 1024;

function parseManifest(value) {
 const m = value && typeof value === 'object' ? value : {};
 const size = (n, max) => Number.isSafeInteger(n) && n > 0 && n <= max;
 if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(m.version) || typeof m.shell !== 'string' || !/^[0-9a-f]{128}$/.test(m.sha512) || !size(m.size, MAX_PACKAGE) || !size(m.codeSize, MAX_CODE)) {
  throw Error('The update information could not be read.');
 }
 return {version: m.version, shell: m.shell, sha512: m.sha512, size: m.size, codeSize: m.codeSize};
}

/**
 * @param {object} o
 * @param {object} o.boot      globalThis.dreamyBoot, see boot.js
 * @param {string} o.current   version of the running code
 * @param {string} o.releases  https://github.com/<owner>/<repo>/releases
 * @param {typeof fetch} o.fetch
 * @param {number} [o.stallMs] give up when nothing arrives for this long
 */
function createCodeUpdates({boot, current, releases, fetch, stallMs = 30000}) {
 const secure = releases.startsWith('https:');

 // Calls `read(response, alive)`; alive() restarts the stall timer.
 async function get(url, read) {
  const controller = new AbortController();
  let timer;
  const alive = () => {clearTimeout(timer); timer = setTimeout(() => controller.abort(Error('net::ERR_TIMED_OUT')), stallMs);};
  alive();
  try {
   const response = await fetch(url, {signal: controller.signal, cache: 'no-store', credentials: 'omit'});
   if (secure && response.url && !response.url.startsWith('https:')) throw Error('The update did not come over a secure connection.');
   if (!response.ok) throw Object.assign(Error(`HTTP ${response.status}`), {status: response.status});
   return await read(response, alive);
  } finally {clearTimeout(timer);}
 }

 /**
  * action: 'latest'     nothing newer
  *         'code'       newer, and only the code has to change
  *         'installer'  newer, but needs a new program around it (Electron or boot.js changed)
  *         'skipped'    newer, but it did not start here before
  *         'unknown'    the newest release has no app-update.json
  */
 async function check(byHand) {
  let manifest;
  try {
   manifest = parseManifest(await get(`${releases}/latest/download/app-update.json`, response => response.json()));
  } catch (error) {
   if (error.status === 404) return {action: 'unknown'};
   throw error;
  }
  if (!boot.newer(manifest.version, current)) return {action: 'latest', manifest};
  if (manifest.shell !== boot.shell) return {action: 'installer', manifest};
  if (!byHand && boot.isBad(manifest.version)) return {action: 'skipped', manifest};
  return {action: 'code', manifest};
 }

 async function download(manifest, onProgress = () => {}) {
  const url = `${releases}/download/v${manifest.version}/Dreamy-Chapter-Saver-${manifest.version}-code.asar.gz`;
  const packed = await get(url, async (response, alive) => {
   const parts = [];
   let got = 0;
   for await (const part of response.body) {
    alive();
    got += part.length;
    if (got > manifest.size) throw Error('The downloaded update is damaged.');
    parts.push(part);
    onProgress(got / manifest.size * 100);
   }
   if (got !== manifest.size) throw Error('The update download was cut short.');
   return Buffer.concat(parts);
  });
  let code;
  try {code = await promisify(gunzip)(packed, {maxOutputLength: manifest.codeSize});} catch {throw Error('The downloaded update is damaged.');}
  if (createHash('sha512').update(code).digest('hex') !== manifest.sha512) throw Error('The downloaded update is damaged.');
  boot.stage(manifest.version, code, manifest.sha512);
 }

 return {check, download};
}

module.exports = {createCodeUpdates, parseManifest};
