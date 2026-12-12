'use strict';
// Applies the "Shorten titles" choices to EPUB files that already exist, so
// chapters do not have to be downloaded again. It edits only the title text in
// the places you switch on; everything else in the book is left as it is.
const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('../vendor/fork/jszip.js');
const Title = require('./title.js');

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, name) => {
 if (name[0] === '#') {
  const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  try {return String.fromCodePoint(code);} catch {return all;}
 }
 return ENTITIES[name.toLowerCase()];
});
const encode = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function attributes(tag) {
 const found = {};
 for (const match of tag.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) found[match[1]] = match[2];
 return found;
}

// The same file name rule the exporter uses for a title.
function fileNameFor(title) {
 const cleaned = path.basename(String(title).replace(/\//g, '-')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 180);
 return (cleaned || 'chapter') + '.epub';
}

async function readText(zip, name) {
 const entry = zip.file(name);
 return entry ? entry.async('string') : null;
}

// Works out what would change in one EPUB. `titles` holds the four switches:
// fileName, heading, toc, bookTitle. Returns the edits and the new file name.
async function inspect(zip, originalName, titles) {
 const container = await readText(zip, 'META-INF/container.xml');
 const opfPath = container && (container.match(/full-path\s*=\s*"([^"]+)"/) || [])[1];
 if (!opfPath) throw Error('Not an EPUB: no package document.');
 const opf = await readText(zip, opfPath);
 if (opf === null) throw Error('Not an EPUB: the package document is missing.');
 const base = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath) + '/';
 const resolve = href => {
  let clean = href.split('#')[0];
  try {clean = decodeURIComponent(clean);} catch {}
  return path.posix.normalize(base + clean);
 };

 const items = [...opf.matchAll(/<item\b[^>]*>/g)].map(match => attributes(match[0]));
 const nav = items.find(item => /\bnav\b/.test(item.properties || ''));
 const ncx = items.find(item => item['media-type'] === 'application/x-dtbncx+xml');
 const pages = items.filter(item => item['media-type'] === 'application/xhtml+xml' && item !== nav && item.href);

 const bookMatch = opf.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/);
 const bookFull = bookMatch ? bookMatch[1] : null;
 const bookShort = bookFull === null ? null : encode(Title.shorten(decode(bookFull)));

 const edits = new Map();
 const labels = new Map();
 const result = {bookBefore: bookFull === null ? '' : decode(bookFull), bookAfter: bookShort === null ? '' : decode(bookShort), edits, fileName: originalName, places: []};
 const mark = place => {if (!result.places.includes(place)) result.places.push(place);};
 const change = (name, text, next) => {
  if (next !== text) edits.set(name, next);
  return next !== text;
 };

 // Chapter pages: their <title> and heading.
 const pageTitles = [];
 for (const item of pages) {
  const name = resolve(item.href);
  const text = await readText(zip, name);
  if (text === null) continue;
  const found = text.match(/<title>([\s\S]*?)<\/title>/);
  if (!found) continue;
  const full = found[1], short = encode(Title.shorten(decode(full)));
  if (short === full) continue;
  labels.set(full, short);
  pageTitles.push(full);
  if (titles.heading) {
   let next = text.split(`<title>${full}</title>`).join(`<title>${short}</title>`);
   next = next.replace(new RegExp(`(<h1\\b[^>]*>)${escapeRegExp(full)}(</h1>)`, 'g'), `$1${short}$2`);
   if (change(name, text, next)) mark('heading');
  }
 }
 if (bookFull !== null && bookShort !== bookFull) labels.set(bookFull, bookShort);

 // Table of contents: the page list and the older NCX.
 if (titles.toc && labels.size) {
  if (nav) {
   const name = resolve(nav.href);
   const text = await readText(zip, name);
   if (text !== null) {
    let next = text;
    for (const [full, short] of labels) next = next.split(`>${full}</a>`).join(`>${short}</a>`);
    if (change(name, text, next)) mark('toc');
   }
  }
  if (ncx) {
   const name = resolve(ncx.href);
   const text = await readText(zip, name);
   if (text !== null) {
    let next = text;
    for (const [full, short] of labels) {
     next = next.replace(new RegExp(`(<navLabel>\\s*<text>)${escapeRegExp(full)}(</text>)`, 'g'), `$1${short}$2`);
    }
    if (change(name, text, next)) mark('toc');
   }
  }
 }

 // The book's own title: package metadata and the NCX docTitle.
 if (titles.bookTitle && bookFull !== null && bookShort !== bookFull) {
  if (change(opfPath, opf, opf.split(`>${bookFull}</dc:title>`).join(`>${bookShort}</dc:title>`))) mark('bookTitle');
  if (ncx) {
   const name = resolve(ncx.href);
   const text = edits.get(name) ?? await readText(zip, name);
   if (text !== null) {
    const next = text.replace(new RegExp(`(<docTitle>\\s*<text>)${escapeRegExp(bookFull)}(</text>)`, 'g'), `$1${bookShort}$2`);
    if (next !== text) {
     edits.set(name, next);
     mark('bookTitle');
    }
   }
  }
 }

 // The file name follows the book title, when that title gets shorter.
 if (titles.fileName && bookFull !== null && bookShort !== bookFull) {
  result.fileName = fileNameFor(decode(bookShort));
  if (result.fileName !== originalName) mark('fileName');
 }
 result.changed = edits.size > 0 || result.fileName !== originalName;
 return result;
}

async function open(file) {
 const buffer = await fs.promises.readFile(file);
 const zip = await JSZip.loadAsync(buffer);
 return zip;
}

// What would change in this file, without touching it.
async function plan(file, titles) {
 const zip = await open(file);
 const result = await inspect(zip, path.basename(file), titles);
 return {file, name: path.basename(file), fileName: result.fileName, bookBefore: result.bookBefore, bookAfter: result.bookAfter, changed: result.changed, places: result.places};
}

// The changed EPUB, as bytes. The mimetype entry stays first and uncompressed,
// as EPUB requires.
async function build(file, titles) {
 const zip = await open(file);
 const result = await inspect(zip, path.basename(file), titles);
 if (!result.changed) return {...result, buffer: null};
 for (const [name, text] of result.edits) zip.file(name, text);
 const mimetype = await readText(zip, 'mimetype');
 if (mimetype !== null) zip.file('mimetype', mimetype, {compression: 'STORE'});
 const buffer = await zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE', mimeType: 'application/epub+zip'});
 // Never hand back something a reader could not open.
 const check = await JSZip.loadAsync(buffer);
 if (!check.file('META-INF/container.xml') || Object.keys(check.files).length !== Object.keys(zip.files).length) {
  throw Error('The rebuilt EPUB did not pass its check.');
 }
 return {...result, buffer};
}

// Every .epub in the given files and folders, folders searched all the way down.
async function collect(paths, {limit = 20000, skip = [], skipPaths = [], onProgress = null} = {}) {
 const skipFull = new Set(skipPaths.map(item => path.resolve(String(item))));
 const found = [];
 const seen = new Set();
 const skipNames = new Set(['_reports', 'node_modules', ...skip]);
 async function visit(target, depth) {
  if (found.length >= limit) return;
  let stat;
  try {stat = await fs.promises.stat(target);} catch {return;}
  if (stat.isDirectory()) {
   if (depth > 0 && (path.basename(target).startsWith('.') || skipNames.has(path.basename(target)))) return;
   if (depth > 30 || (depth > 0 && skipFull.has(path.resolve(target)))) return;
   if (onProgress) onProgress(found.length, target);
   let names;
   try {names = await fs.promises.readdir(target);} catch {return;}
   for (const name of names.sort()) await visit(path.join(target, name), depth + 1);
  } else if (stat.isFile() && /\.epub$/i.test(target) && !seen.has(target)) {
   seen.add(target);
   found.push(target);
   if (onProgress) onProgress(found.length, path.dirname(target));
  }
 }
 for (const target of paths) await visit(path.resolve(String(target)), 0);
 return found;
}

module.exports = {collect, plan, build, fileNameFor, decode, encode};
