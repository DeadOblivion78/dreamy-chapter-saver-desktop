'use strict';
// End-to-end checks against the mock site. On Linux run it under xvfb-run.
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const cases = [
 ['range, 8 at once, 24 chapters', {start: {mode: 'range', first: 0, last: 23, parallel: 8}, site: {last: 30}}, r => r.status === 'complete' && r.saved === 24 && r.files.length === 24],
 ['page styles hide navigation, comments and footer', {start: {mode: 'range', first: 1, last: 1, parallel: 1}}, r => r.saved === 1 && r.hasText && r.clutter === 0 && r.styleSheet],
 ['a style rule that hides the chapter is left off', {start: {mode: 'range', first: 3, last: 4, parallel: 2}, site: {gridLayout: [3, 4]}}, r => r.saved === 2 && r.hasText && r.clutter === 0 && r.styleSheet && /div\.grid/.test(r.message) && !/Banners/.test(r.message)],
 ['text inside a display: contents wrapper is kept', {start: {mode: 'range', first: 3, last: 4, parallel: 2}, site: {contentsLayout: [3, 4]}}, r => r.status === 'complete' && r.saved === 2 && r.hasText],
 ['a capture that loses its text is redone from the chapter box', {start: {mode: 'range', first: 3, last: 5, parallel: 2}, breakCapture: true}, r => r.status === 'complete' && r.saved === 3 && r.hasText && /second capture/.test(r.message)],
 ['a chapter parked in a hidden box is shown and saved at once', {start: {mode: 'range', first: 3, last: 6, parallel: 3}, site: {streaming: [3, 4, 5, 6], last: 8}}, r => r.status === 'complete' && r.saved === 4 && r.hasText && !/second capture/.test(r.message)],
 ['a near-empty chapter is never kept as finished', {start: {mode: 'range', first: 3, last: 3, parallel: 1}, site: {tinyChapters: [3]}}, r => r.status === 'error' && r.saved === 0 && !r.files.some(file => file.endsWith('.epub')) && /words/.test(r.message)],
 ['titles are shortened to "Chapter …"', {start: {mode: 'range', first: 2, last: 2, parallel: 1}}, r => r.bookTitle === 'Chapter 2: The Title Of 2 (1)' && r.files[0] === 'Chapter 2_ The Title Of 2 (1).epub'],
 ['each title place can be switched separately', {start: {mode: 'range', first: 2, last: 2, parallel: 1}, titles: {fileName: false, heading: true, toc: false, bookTitle: true}}, r => r.heading === 'Chapter 2: The Title Of 2 (1)' && r.bookTitle === 'Chapter 2: The Title Of 2 (1)' && /^Test Novel/.test(r.toc) && /^Test Novel/.test(r.files[0])],
 ['one at a time', {start: {mode: 'range', first: 1, last: 3, parallel: 1}}, r => r.status === 'complete' && r.saved === 3],
 ['current + last stops at the last chapter', {from: 5, start: {mode: 'current-last', parallel: 4}}, r => r.status === 'complete' && r.chapters.join() === '5,6,7,8,9,10,11,12' && r.files.length === 8],
 ['current + last stops at a locked chapter', {from: 5, start: {mode: 'current-last', parallel: 4}, site: {locked: [8]}}, r => r.status === 'complete' && r.chapters.join() === '5,6,7' && r.files.length === 3],
 ['custom list', {start: {mode: 'custom', list: '1,3,5-7,11', parallel: 3}}, r => r.saved === 6 && r.chapters.join() === '1,3,5,6,7,11'],
 ['range with a locked chapter', {start: {mode: 'range', first: 1, last: 12, parallel: 4}, site: {locked: [6]}}, r => r.status === 'error' && r.chapters.join() === '1,2,3,4,5' && r.files.length === 5],
 ['stop button', {start: {mode: 'range', first: 1, last: 20, parallel: 4}, site: {last: 30}, stopWhenSaved: 3}, r => r.status === 'stopped' && r.saved >= 3 && r.saved < 20],
 ['escape key', {start: {mode: 'range', first: 1, last: 20, parallel: 4}, site: {last: 30}, escapeAfterMs: 3000}, r => r.status === 'stopped' && r.saved < 20],
 ['navigating by hand stops the run', {start: {mode: 'range', first: 1, last: 20, parallel: 4}, site: {last: 30}, navigateAfterMs: 2500}, r => r.status !== 'complete' && r.saved < 20],
 ['extra delays', {start: {mode: 'range', first: 1, last: 4, parallel: 4, loadDelay: 0.5, saveDelay: 0.5}}, r => r.status === 'complete' && r.saved === 4]
];
let failed = 0;
for (const [name, options, ok] of cases) {
 options.start = {loadDelay: 0, saveDelay: 0, ...options.start};
 const output = execFileSync(process.execPath, [path.join(__dirname, 'run.js'), JSON.stringify(options)], {encoding: 'utf8'});
 const result = JSON.parse(output);
 const pass = ok(result);
 if (!pass) failed++;
 console.log(`${pass ? 'ok  ' : 'FAIL'} ${name} (${result.seconds}s) ${pass ? '' : JSON.stringify(result)}`);
}
process.exitCode = failed ? 1 : 0;
