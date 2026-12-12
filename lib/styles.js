'use strict';
// Save as eBook's style library, run in the main process. The selection and
// import rules are Save as eBook's own code (vendor/fork/styleLibrary.js), so a
// library exported from the extension picks the same sheets, in the same order,
// for the same page.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const context = vm.createContext({console, crypto: globalThis.crypto, URL});
for (const file of ['vendor/fork/cssSanitizer.js', 'vendor/fork/styleLibrary.js']) {
 const full = path.join(__dirname, '..', file);
 vm.runInContext(fs.readFileSync(full, 'utf8'), context, {filename: full});
}
const lib = name => context[name];

// The library this app starts with: your exported Save as eBook settings.
function defaultLibrary() {
 const text = fs.readFileSync(path.join(__dirname, '..', 'styles', 'default-styles.json'), 'utf8');
 return fromExport(text).library;
}

// An exported file replaces the library: it is the whole set of styles, with
// each one switched on or off as it was in the extension.
function fromExport(text) {
 const result = lib('readStyleImport')(text);
 if (result.error) {
  throw Error(result.error === 'empty' ? 'That file has no styles in it.' : 'That file is not a Save as eBook styles export.');
 }
 const library = lib('normalizeStyleLibrary')({version: 2, entries: result.entries});
 return {library, stripped: result.stripped.length, unusable: result.unusable.length};
}

function normalize(library) {
 return lib('normalizeStyleLibrary')(library);
}

// The sheets for a page, in cascade order: themes by priority, then site styles
// from least to most specific. Only enabled styles with css.
function select(url, library) {
 return lib('selectStylesForUrl')(url, normalize(library)).map(entry => ({id: entry.id, title: entry.title, css: entry.css}));
}

// What the sidebar lists.
function summary(library) {
 return normalize(library).entries.map(entry => ({
  id: entry.id, title: entry.title || '(untitled)', description: entry.description,
  scope: entry.scope, enabled: entry.enabled, tags: entry.tags
 }));
}

function setEnabled(library, id, enabled) {
 const updated = normalize(library);
 const entry = updated.entries.find(item => item.id === id);
 if (entry) entry.enabled = !!enabled;
 return updated;
}

module.exports = {defaultLibrary, fromExport, normalize, select, summary, setEnabled};
