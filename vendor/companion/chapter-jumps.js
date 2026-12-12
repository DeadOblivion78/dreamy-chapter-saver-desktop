(() => {
 if(window.top!==window) return;

 const headingSelector='h2,h3,[role="heading"]';
 const novelPath=()=>location.pathname.match(/^\/novel\/[^/]+(?=\/?$)/)?.[0];
 const controls=document.createElement('span');
 controls.id='dreamy-chapter-jumps';
 controls.style.cssText='display:inline-flex;align-items:center;flex:none';
 const shadow=controls.attachShadow({mode:'open'});
 shadow.innerHTML=`
  <style>
   div {display:flex;gap:4px}
   button {
    display:inline-flex;align-items:center;gap:3px;min-height:28px;
    padding:2px 6px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);
    background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;
    font:600 11px/1.2 system-ui,sans-serif;cursor:pointer;white-space:nowrap;
   }
   button:hover {background:color-mix(in srgb,currentColor 16%,transparent)}
   button:focus-visible {outline:2px solid currentColor;outline-offset:2px}
  </style>
  <div role="group" aria-label="Chapter list navigation">
   <button type="button" aria-label="Jump to top of chapter list"><span aria-hidden="true">↑</span> Top</button>
   <button type="button" aria-label="Jump to bottom of chapter list"><span aria-hidden="true">↓</span> Bottom</button>
  </div>`;
 const [top,bottom]=shadow.querySelectorAll('button');
 let scrollport=null;
 let frame=0;

 // Both the desktop card and the mobile drawer have a chapter heading
 // followed by a scrollable branch of links for the current novel.
 function findScrollport(heading, path) {
  const chapterPrefix=location.origin+path+'/chapter/';
  for(let branch=heading;branch.parentElement && branch.parentElement!==document.body;branch=branch.parentElement) {
   for(let sibling=branch.nextElementSibling;sibling;sibling=sibling.nextElementSibling) {
    if(!sibling.getClientRects().length) continue;
    for(const link of sibling.querySelectorAll('a[href*="/chapter/"]')) {
     if(!link.href.startsWith(chapterPrefix) || !link.getClientRects().length) continue;
     for(let candidate=link.parentElement;candidate && sibling.contains(candidate);candidate=candidate.parentElement) {
      if(candidate.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(candidate).overflowY)) return candidate;
     }
    }
   }
  }
  return null;
 }

 function sync() {
  frame=0;
  for(const copy of document.querySelectorAll('#dreamy-chapter-jumps')) {
   if(copy!==controls) copy.remove();
  }
  const path=novelPath();
  if(path) {
   for(const heading of document.querySelectorAll(headingSelector)) {
    if(heading.textContent.trim()!=='Chapters' || !heading.getClientRects().length) continue;
    const candidate=findScrollport(heading,path);
    if(!candidate || candidate.scrollHeight-candidate.clientHeight<=1) continue;
    scrollport=candidate;
    if(heading.nextElementSibling!==controls) heading.after(controls);
    return;
   }
  }
  scrollport=null;
  controls.remove();
 }

 function schedule() {
  if(!frame && (controls.isConnected || novelPath())) frame=requestAnimationFrame(sync);
 }

 function jump(toBottom) {
  // A filter may have swapped out the list since the button was rendered.
  if(frame) cancelAnimationFrame(frame);
  sync();
  scrollport?.scrollTo({top:toBottom?scrollport.scrollHeight:0,behavior:'instant'});
 }

 top.addEventListener('click',()=>jump(false));
 bottom.addEventListener('click',()=>jump(true));
 new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true});
 window.addEventListener('resize',schedule);
 window.addEventListener('popstate',schedule);
 window.navigation?.addEventListener('currententrychange',schedule);
 schedule();
})();
