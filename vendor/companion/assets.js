// Readiness for content that Save as eBook can capture. Hidden images are
// excluded, matching its visibility check; below-fold images still count.
globalThis.DreamyAssets = (() => {
 const decoded=new WeakMap();
 function isLastChapter() {
  const article=document.querySelector('.chapter-content');
  const main=article?.closest('main') || document.querySelector('main');
  if(!article || !main) return false;
  const normalize=text=>text.trim().replace(/\s+/g,' ');
  const endLabel=/^(?:no (?:next|more|further) chapters?(?: (?:available|yet))?|there (?:is|are) no (?:next|more|further) chapters?|end of (?:the )?(?:story|series|novel)|(?:this is the )?(?:last|final) chapter)[.!]?$/i;
  const walker=document.createTreeWalker(main,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) {
   const node=walker.currentNode;
   const label=node.parentElement;
   if(!label || article.contains(label) ||
      !(article.compareDocumentPosition(label)&Node.DOCUMENT_POSITION_FOLLOWING)) continue;
   const text=normalize(node.textContent);
   if(!endLabel.test(text) || !label.getClientRects().length || getComputedStyle(label).visibility!=='visible') continue;
   // The site's terminal card has a separate Next label and no link. Allow
   // the same marker in a disabled Next control if the markup changes.
   const control=label.closest('a,button,[role="button"],[aria-disabled],[disabled]');
   const disabled=control?.matches(':disabled,[aria-disabled="true"],[disabled]');
   if(control && !disabled) continue;
   if(disabled && /^no (?:next|more|further) chapters?\b/i.test(text)) return true;
   for(let group=label;group && group!==main;group=group.parentElement) {
    if(/^next(?: chapter)?\s+/i.test(normalize(group.innerText)) &&
       endLabel.test(normalize(group.innerText).replace(/^next(?: chapter)?\s+/i,''))) return true;
    if(group===control) break;
   }
   if(disabled && /^next(?: chapter)?$/i.test(normalize(control.getAttribute('aria-label') || ''))) return true;
  }
  return false;
 }
 function unavailableChapter() {
  const status=performance.getEntriesByType('navigation')[0]?.responseStatus;
  if(status===404 || status===410) return 'missing';
  if(status===402) return 'locked';
  // Chapter prose can quote an error message. Require a matching page heading
  // outside the chapter body as well as the explanatory text from the site.
  const headings=Array.from(document.querySelectorAll('h1,h2,h3,[role="heading"]'))
   .filter(heading=>!heading.closest('.chapter-content') && heading.getClientRects().length)
   .map(heading=>heading.innerText.trim().toLowerCase());
  const hasChapter=document.querySelector('.chapter-content');
  const mayBeMissing=headings.includes('404') || !hasChapter;
  const mayBeLocked=headings.includes('chapter locked') || !hasChapter;
  if(!mayBeMissing && !mayBeLocked) return null;
  const lines=(document.body?.innerText || '').split('\n').map(line=>line.trim().toLowerCase());
  if(mayBeMissing && lines.includes('404') && lines.some(line=>/^this page could not be found\.?$/.test(line))) return 'missing';
  if(mayBeLocked && lines.includes('chapter locked') && lines.some(line=>
   /^unlock this chapter to continue reading\.?$/.test(line) || /^unlock for \d+ coins?$/.test(line))) return 'locked';
  return null;
 }
 function promoteLazyImage(img) {
  let changed=false;
  if(img.loading!=='eager') img.loading='eager';
  const raw=img.getAttribute('src') || '';
  const placeholder=!raw || raw.startsWith('data:') || (img.complete && img.naturalWidth>0 && img.naturalWidth<=2 && img.naturalHeight<=2);
  if(placeholder) {
   const source=['data-src','data-original','data-lazy-src','data-original-src','data-image-src','data-actualsrc','data-url'].map(a=>img.getAttribute(a)).find(Boolean);
   if(source && source!==raw) {img.src=source;changed=true;}
   const srcset=img.getAttribute('data-srcset') || img.getAttribute('data-lazy-srcset');
   if(srcset && srcset!==img.getAttribute('srcset')) {img.srcset=srcset;changed=true;}
  }
  const picture=img.closest('picture');
  if(picture) picture.querySelectorAll('source[data-srcset]').forEach(source=>{
   if(!source.getAttribute('srcset')) {source.srcset=source.getAttribute('data-srcset');changed=true;}
  });
  return changed;
 }
 function inspect() {
  const unavailable=unavailableChapter();
  if(unavailable) return {ready:false,unavailable};
  const article=document.querySelector('article.chapter-content, .chapter-content');
  const text=article?.innerText.trim() || '';
  const images=Array.from(document.images).filter(img=>img.offsetWidth || img.offsetHeight || img.getClientRects().length);
  let loaded=0,error='';
  const sources=[];
  images.forEach((img,index)=>{
   const promoted=promoteLazyImage(img);
   const source=img.currentSrc || img.getAttribute('src') || img.getAttribute('srcset') || '';
   sources.push(source);
   if(promoted || !source || !img.complete) return;
   if(img.naturalWidth<=0 || img.naturalHeight<=0) {
    let name=`image ${index+1}`;
    try {if(!source.startsWith('data:')) name=new URL(source,location.href).pathname.split('/').pop() || name;}catch{}
    error ||= `Image failed to load (${name.slice(0,100)}). The run stopped before saving this chapter.`;
    return;
   }
   let record=decoded.get(img);
   if(!record || record.source!==source) {
    record={source,ready:false,error:false};decoded.set(img,record);
    Promise.resolve().then(()=>img.decode()).then(()=>{record.ready=true;},()=>{record.error=true;});
   }
   if(record.error) error ||= `Image ${index+1} could not be decoded. The run stopped before saving this chapter.`;
   if(record.ready) loaded++;
  });
  const textReady=document.readyState!=='loading' && text.length>=80;
  return {ready:textReady && loaded===images.length && !error,textReady,text,loaded,total:images.length,error,signature:text+'\n'+JSON.stringify(sources)};
 }
 return {inspect,isLastChapter};
})();
