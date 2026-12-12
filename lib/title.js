// Chapter titles as you want them in the book: from "Chapter" on, without the
// series name in front or " - Dreamy Translations" after.
//   "Climbing the Tower with 13 Mythic Traits - Chapter 1: Too Many Mythic-Rank Traits (1) - Dreamy Translations"
//   -> "Chapter 1: Too Many Mythic-Rank Traits (1)"
// A title without a numbered "Chapter" keeps everything except the site name.
globalThis.DreamyTitle = (() => {
 const SITE_SUFFIX = /\s*[-–—|·:]\s*Dreamy\s+Translations\s*$/i;
 function shorten(raw) {
  const original = String(raw || '').replace(/\s+/g, ' ').trim();
  let title = original.replace(SITE_SUFFIX, '').trim();
  // Prefer "Chapter N" at the start or right after a separator, so a series
  // name that happens to contain the word is not cut in the middle.
  const separated = title.match(/(?:^|\s[-–—|·:]\s)(Chapter\s+\d[\s\S]*)$/i);
  const anywhere = title.match(/\b(Chapter\s+\d[\s\S]*)$/i);
  const found = separated || anywhere;
  if (found) title = found[1].trim();
  return title || original;
 }
 return {shorten};
})();
if (typeof module === 'object' && module.exports) module.exports = globalThis.DreamyTitle;
