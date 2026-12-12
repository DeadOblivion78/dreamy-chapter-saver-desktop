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

// A stylesheet's top-level rules, so one rule that hides the chapter can be
// left off without losing the rest of its style. Comments and strings are
// skipped over; @media and similar blocks stay whole.
function splitRules(css) {
 const rules = [];
 let depth = 0, start = 0, quote = null;
 for (let i = 0; i < css.length; i++) {
  const ch = css[i];
  if (quote) {
   if (ch === '\\') i++;
   else if (ch === quote) quote = null;
   continue;
  }
  if (ch === '/' && css[i + 1] === '*') {
   const end = css.indexOf('*/', i + 2);
   i = end < 0 ? css.length : end + 1;
   continue;
  }
  if (ch === '"' || ch === "'") quote = ch;
  else if (ch === '{') depth++;
  else if (ch === '}' && depth > 0 && --depth === 0) {
   rules.push(css.slice(start, i + 1).trim());
   start = i + 1;
  } else if (ch === ';' && depth === 0) {
   rules.push(css.slice(start, i + 1).trim());
   start = i + 1;
  }
 }
 const rest = css.slice(start).trim();
 if (rest) rules.push(rest);
 return rules.filter(Boolean);
}

module.exports = {splitRules, defaultLibrary, fromExport, normalize, select, summary, setEnabled};
