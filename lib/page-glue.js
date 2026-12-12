// Runs inside the chapter page's isolated world, after the Save as eBook scripts
// and the readiness code. It stands in for the extension's content script and
// for the bridge: the main process calls these functions over IPC.
(() => {
 const listeners = chrome.__listeners;

 // Same dispatch rules as chrome.runtime.onMessage: a listener that returns
 // true answers later; the first answer wins.
 function deliver(message) {
  return new Promise(resolve => {
   let answered = false, waiting = false;
   const sendResponse = value => {
    if (answered) return;
    answered = true;
    resolve(value);
   };
   for (const listener of listeners) {
    try {
     if (listener(message, {id: 'dreamy-desktop'}, sendResponse) === true) waiting = true;
    } catch (error) {
     console.log('Error:', error);
    }
   }
   if (!waiting && !answered) resolve(undefined);
  });
 }

 // The readiness loop compares signatures every 200 ms. The signature holds the
 // whole chapter text plus every image address, so only a hash of it crosses
 // the process boundary.
 function hash(text) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
   const code = text.charCodeAt(i);
   h1 = Math.imul(h1 ^ code, 2654435761);
   h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + ':' + text.length;
 }

 globalThis.__dreamyRpc = {
  ping: () => ({url: location.href, documentTimeOrigin: performance.timeOrigin}),
  inspect() {
   const assets = DreamyAssets.inspect();
   return {
    url: location.href,
    ready: !!assets.ready,
    textReady: !!assets.textReady,
    loaded: assets.loaded || 0,
    total: assets.total || 0,
    error: assets.error || '',
    unavailable: assets.unavailable || '',
    signature: assets.signature ? hash(assets.signature) : ''
   };
  },
  isLastChapter: () => DreamyAssets.isLastChapter(),
  // How much chapter text is on screen. A style that hides the chapter (or a
  // box around it) makes this drop, and is then left off - see main.js.
  chapterText() {
   const article = document.querySelector('article.chapter-content, .chapter-content');
   const rendered = !!article && article.getClientRects().length > 0;
   return {length: rendered ? article.innerText.replace(/\s+/g, ' ').trim().length : 0};
  },
  // Same request the companion sent through the bridge: the capture stays in
  // this page, and only a small summary comes back.
  async extract({jobId, webp, includeStyle, readerMode, shortTitles, appliedStyles}) {
   await deliver({type: 'dreamy-automation', enabled: true});
   const reply = await deliver({
    type: 'extract-page', includeStyle: !!includeStyle, readerMode: !!readerMode, dreamyShortTitles: !!shortTitles,
    appliedStyles: Array.isArray(appliedStyles) ? appliedStyles.filter(style => style && typeof style.css === 'string') : [],
    dreamyWebp: !!webp, dreamyLocal: true, jobId
   });
   return reply || null;
  },
  async build({jobId}) {
   const reply = await deliver({shortcut: 'dreamy-build-local', jobId});
   return reply || {ok: false};
  }
 };
})();
