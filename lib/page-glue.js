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
   // The site streams a page into a hidden box and moves it into place from a
   // requestAnimationFrame callback. A page that is not being painted never
   // runs that callback, so the chapter text can sit in the DOM, readable but
   // not shown. Text in a box that is not shown is not ready.
   const article = document.querySelector('article.chapter-content, .chapter-content');
   const hiddenContent = !assets.unavailable && !!article && !article.getClientRects().length;
   if (hiddenContent) {
    assets.ready = false;
    assets.textReady = false;
   }
   return {
    url: location.href,
    hiddenContent,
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
  // What the page looks like around the chapter, for a bug report when a
  // capture comes back without the chapter's text.
  diagnose() {
   const article = document.querySelector('article.chapter-content, .chapter-content');
   const chain = [];
   for (let node = article; node && node.nodeType === 1; node = node.parentElement) {
    const style = getComputedStyle(node);
    chain.push({tag: node.tagName.toLowerCase(), id: node.id || '', className: String(node.className || '').slice(0, 200),
     display: style.display, visibility: style.visibility, contentVisibility: style.contentVisibility,
     offsetWidth: node.offsetWidth, offsetHeight: node.offsetHeight, rects: node.getClientRects().length,
     attributes: Array.from(node.attributes).map(a => a.name).filter(name => !['class', 'id', 'style'].includes(name)).slice(0, 20),
     inlineStyle: (node.getAttribute('style') || '').slice(0, 200)});
   }
   const paragraphs = article ? Array.from(article.querySelectorAll('p, div, span')) : [];
   return {url: location.href, title: document.title, hasArticle: !!article,
    visibilityState: document.visibilityState, hidden: document.hidden, hasFocus: document.hasFocus(),
    viewport: [innerWidth, innerHeight], readyState: document.readyState,
    articleTextContent: article ? article.textContent.length : 0,
    articleElements: paragraphs.length, articleElementsWithoutBox: paragraphs.filter(node => !node.getClientRects().length).length,
    shadowHosts: Array.from(document.querySelectorAll('*')).filter(node => node.shadowRoot).length,
    articleImages: article ? article.querySelectorAll('img').length : 0,
    articleText: article ? article.innerText.length : 0, bodyText: document.body.innerText.length,
    chain, html: document.documentElement.outerHTML.slice(0, 3000000)};
  },
  chapterText() {
   const article = document.querySelector('article.chapter-content, .chapter-content');
   const rendered = !!article && article.getClientRects().length > 0;
   const clean = text => String(text || '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim().length;
   // length: what is drawn. total: the text in the chapter box whether or not
   // it is drawn, which is what a saved copy has to hold.
   return {rendered, length: rendered ? clean(article.innerText) : 0, total: article ? Math.max(clean(article.textContent), clean(article.innerText)) : 0};
  },
  // Same request the companion sent through the bridge: the capture stays in
  // this page, and only a small summary comes back.
  async extract({jobId, webp, includeStyle, readerMode, articleOnly, appliedStyles}) {
   await deliver({type: 'dreamy-automation', enabled: true});
   const reply = await deliver({
    type: 'extract-page', includeStyle: !!includeStyle, readerMode: !!readerMode, dreamyArticleOnly: !!articleOnly,
    appliedStyles: Array.isArray(appliedStyles) ? appliedStyles.filter(style => style && typeof style.css === 'string') : [],
    dreamyWebp: !!webp, dreamyLocal: true, jobId
   });
   return reply || null;
  },
  async build({jobId, titles}) {
   const reply = await deliver({shortcut: 'dreamy-build-local', jobId, titles: titles || {}});
   return reply || {ok: false};
  }
 };
})();
