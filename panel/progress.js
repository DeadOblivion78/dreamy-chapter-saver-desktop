globalThis.DreamyProgress = (() => {
 const styles = `
  .dreamy-panel {
   --surface:#101a27; --inset:#142236; --anchor:#192b40; --edge:#2c4158;
   --text:#edf5ff; --muted:#a8bacf; --blue:#94caff; --saved:#a0e6d4; --danger:#ffc1bc;
   background:var(--surface); color:var(--text); color-scheme:dark;
   font:14px/1.4 system-ui,sans-serif;
  }
  .dreamy-panel *, .dreamy-panel {box-sizing:border-box}
  .dreamy-panel [hidden] {display:none!important}
  .dreamy-panel h1, .dreamy-panel h2, .dreamy-panel p {margin:0}
  .dreamy-panel h1, .dreamy-panel h2 {font-size:16px;font-weight:650}
  .dreamy-panel header {display:flex;align-items:center;gap:11px;padding:14px 16px;border-bottom:1px solid var(--edge)}
  .dreamy-panel .glyph {
   width:34px;height:34px;flex:none;display:grid;place-items:center;border-radius:9px;
   color:var(--blue);background:var(--anchor);font-size:18px;
  }
  .dreamy-panel .muted {color:var(--muted);font-size:12px;overflow-wrap:anywhere}
  .dreamy-panel .body {display:grid;gap:12px;padding:14px 16px}
  .dreamy-panel #activity, .dreamy-panel #activity > .body {
   display:flex;flex-direction:column;min-height:0;
  }
  .dreamy-panel #activity > .body > :not(.rail-track), .dreamy-panel #activity > footer {flex:none}
  .dreamy-panel #status {color:var(--blue);font-weight:650;overflow-wrap:anywhere}
  .dreamy-panel [data-state="complete"] #status {color:var(--saved)}
  .dreamy-panel [data-state="error"] #status {color:var(--danger)}
  .dreamy-panel .progress-detail {margin-top:2px}
  .dreamy-panel progress {width:100%;height:5px;display:block;accent-color:var(--blue)}
  .dreamy-panel button {
   width:100%;min-height:40px;border:1px solid var(--edge);border-radius:9px;padding:7px 11px;
   color:var(--text);background:var(--anchor);font:inherit;font-weight:650;cursor:pointer;
  }
  .dreamy-panel button:hover:not(:disabled) {filter:brightness(1.13)}
  .dreamy-panel button:disabled {opacity:.55;cursor:wait}
  .dreamy-panel button.primary {color:#112233;background:var(--blue);border-color:transparent}
  .dreamy-panel :focus-visible {outline:2px solid var(--blue);outline-offset:2px}
  .dreamy-panel kbd {margin-left:7px;font:11px system-ui,sans-serif}
  .dreamy-panel footer {padding:10px 16px 12px;border-top:1px solid var(--edge)}
  .dreamy-panel .rail-track {
   --row-height:48px; --slide:320ms cubic-bezier(.22,.7,.3,1);
   display:flex;flex-direction:column;min-height:0;
   border:1px solid var(--edge);border-radius:11px;background:var(--inset);overflow:hidden;
  }
  .dreamy-panel .rail-row {
   position:relative;display:grid;grid-template-columns:15px minmax(0,1fr) max-content;
   align-items:center;gap:6px;min-width:0;height:var(--row-height);padding:3px 10px 3px 12px;
  }
  .dreamy-panel .rail-row::before {
   content:"";position:absolute;left:19px;inset-block:0;width:1px;background:var(--edge);
  }
  .dreamy-panel .dot {
   z-index:1;justify-self:center;width:8px;height:8px;border-radius:50%;
   background:var(--saved);box-shadow:0 0 0 3px var(--inset);
  }
  .dreamy-panel .rail-row[data-newest] {background:#1b3047}
  .dreamy-panel .rail-row strong, .dreamy-panel .row-details {
   display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  }
  .dreamy-panel .rail-row strong {font-size:13px;font-weight:620}
  .dreamy-panel .row-details, .dreamy-panel .anchor-label {color:var(--muted);font-size:11px}
  .dreamy-panel .row-end {display:grid;text-align:end;white-space:nowrap}
  .dreamy-panel .chapter-title {display:flex;align-items:baseline;gap:5px;white-space:nowrap;overflow:hidden}
  .dreamy-panel .chapter-title strong {flex:none}
  .dreamy-panel .chapter-title .anchor-label {overflow:hidden;text-overflow:ellipsis}
  .dreamy-panel .elapsed {display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}
  .dreamy-panel #total-time {color:var(--blue);font-size:14px;font-weight:650}
  .dreamy-panel #total-time, .dreamy-panel .duration {font-variant-numeric:tabular-nums}
  .dreamy-panel .duration {color:var(--saved);font-size:11px}
  .dreamy-panel .size {color:var(--muted);font-size:12px}
  .dreamy-panel .pin {background:var(--anchor)}
  .dreamy-panel .pin-bottom {border-top:1px solid var(--edge)}
  .dreamy-panel .scrollport li:first-child::before {top:50%}
  .dreamy-panel .pin-bottom::before {bottom:50%}
  .dreamy-panel .final-slot {flex:none;height:0;overflow:hidden;visibility:hidden;transition:height var(--slide)}
  .dreamy-panel .rail-track[data-final] .final-slot {height:var(--row-height);visibility:visible}
  .dreamy-panel .scrollport {
   min-height:0;overflow-y:auto;overflow-anchor:none;
   overscroll-behavior-y:contain;scrollbar-gutter:stable;scrollbar-color:#54708f var(--inset);
   scrollbar-width:thin;
  }
  .dreamy-panel .scrollport:focus-visible {outline-offset:-3px}
  .dreamy-panel .scrollport ul {list-style:none;padding:0;margin:0}
  .dreamy-panel .scrollport li {box-shadow:inset 0 -1px #2c41586b}
  .dreamy-panel .totals {display:flex;justify-content:space-between;gap:4px 12px;flex-wrap:wrap}
  .dreamy-panel .batch-counts {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:0}
  .dreamy-panel .batch-counts > div {background:var(--inset);border:1px solid var(--edge);border-radius:9px;padding:7px 10px}
  .dreamy-panel .batch-counts dd {margin:2px 0 0;color:var(--text);font-size:16px;font-weight:650;overflow-wrap:anywhere}
  .dreamy-panel .batch-counts .incomplete {display:block;color:var(--muted);font-size:11px;font-weight:400}
  .dreamy-panel .row-details, .dreamy-panel .size, .dreamy-panel .totals, .dreamy-panel .batch-counts dd {font-variant-numeric:tabular-nums}
  .dreamy-panel #availability {margin-top:-4px}
  .dreamy-panel #availability dd {font-size:14px;color:var(--saved)}
  .dreamy-panel #availability:not([data-complete]) div:last-child dd {color:#d1b5ff}
  @media (prefers-reduced-motion:reduce) {
   .dreamy-panel .final-slot {transition:none}
  }
 `;
 const valid = value => Number.isSafeInteger(value) && value >= 0;
 const numbers = new Intl.NumberFormat();
 function duration(ms) {
  const tenths=Math.round(ms/100);
  const seconds=(tenths%600/10).toFixed(1);
  if(tenths<600) return seconds+'s';
  const minutes=Math.floor(tenths/600);
  const hours=Math.floor(minutes/60);
  return (hours?hours+'h ':'')+(minutes%60)+'m '+seconds+'s';
 }
 function format(bytes) {
  if(!valid(bytes)) return 'Unavailable';
  const units=['B','KB','MB','GB','TB'];
  let value=bytes,index=0;
  while(value>=1000 && index<units.length-1) {value/=1000;index++;}
  return index===0? `${value} B` : `${value.toFixed(2)} ${units[index]}`;
 }
 function addStyles(target, extra='') {
  const sheet=document.createElement('style');
  sheet.textContent=styles+extra;
  target.append(sheet);
 }
 function create(container, onAction) {
  container.innerHTML=`
   <div class="body">
    <div><p id="status" role="status"></p><p id="progress-detail" class="muted progress-detail"></p></div>
    <progress id="progress" aria-label="Chapter export progress" max="1" value="0"></progress>
    <div class="rail-track" hidden>
     <div class="scrollport" role="region" aria-label="Exported chapters" tabindex="0"><ul id="file-size-list"></ul></div>
     <div class="final-slot" id="last-export" hidden><div class="rail-row pin pin-bottom"></div></div>
    </div>
    <div class="totals muted"><span id="count"></span><span id="total-size"></span></div>
    <dl class="batch-counts" aria-label="Batch totals">
     <div><dt class="muted">Total words</dt><dd id="total-words"></dd></div>
     <div><dt class="muted">Total images</dt><dd id="total-images"></dd></div>
    </dl>
    <dl id="availability" class="batch-counts" aria-label="Novel availability" aria-live="polite" hidden>
     <div><dt class="muted">Latest free</dt><dd></dd></div>
     <div><dt class="muted">Latest premium</dt><dd></dd></div>
    </dl>
   </div>
   <footer><div class="elapsed muted" hidden>Total time <span id="total-time" role="timer"></span></div>
    <button id="stop" type="button" aria-keyshortcuts="Escape"></button></footer>`;
  const get=selector=>container.querySelector(selector);
  const track=get('.rail-track'), port=get('.scrollport'), history=get('#file-size-list');
  const finalSlot=get('#last-export'), final=finalSlot.firstElementChild;
  const status=get('#status'), detail=get('#progress-detail'), progress=get('#progress');
  const count=get('#count'), total=get('#total-size'), action=get('#stop');
  const clock=get('#total-time');
  let timer,clockStart;
  function tick() {
   clock.textContent=duration(Math.max(0,Date.now()-clockStart));
  }
  function renderClock(run) {
   const active=run?.status==='running';
   const visible=valid(run?.startedAt) && (active || valid(run.finishedAt));
   clock.parentElement.hidden=!visible;
   if(timer && (!visible || !active || clockStart!==run.startedAt)) {
    clearInterval(timer);
    timer=null;
   }
   if(!visible) return;
   clockStart=run.startedAt;
   if(active) tick();
   else clock.textContent=duration(Math.max(0,run.finishedAt-clockStart));
   if(active && !timer) timer=setInterval(tick,100);
  }
  const words=get('#total-words'), images=get('#total-images');
  const availability=globalThis.DreamyAvailability?.bind(get('#availability'));
  const motion=matchMedia('(prefers-reduced-motion:reduce)');
  let runId, renderedCount=-1, pinnedFinal=false, followFrame=0, following=true;
  action.addEventListener('click',onAction);
  function atBottom() {
   return port.scrollHeight-port.clientHeight-port.scrollTop<2;
  }
  function letUserScroll() {
   cancelAnimationFrame(followFrame);
   following=false;
  }
  for(const event of ['wheel','touchstart','pointerdown','keydown']) port.addEventListener(event,letUserScroll,{passive:true});
  window.addEventListener('resize',()=>{
   if(following) port.scrollTop=port.scrollHeight;
  });
  function fillRow(row, file, label='') {
   row.innerHTML=`<span class="dot" aria-hidden="true"></span>
    <div><div class="chapter-title"><strong></strong></div><span class="row-details"></span></div>
    <div class="row-end"><span class="size"></span><span class="duration"></span><span class="anchor-label"></span></div>`;
   row.querySelector('strong').textContent=`Chapter ${file.chapter}`;
   const parts=[];
   if(valid(file?.wordCount)) parts.push(`${numbers.format(file.wordCount)} ${file.wordCount===1?'word':'words'}`);
   if(valid(file?.imageCount)) parts.push(`${numbers.format(file.imageCount)} ${file.imageCount===1?'image':'images'}`);
   row.querySelector('.row-details').textContent=parts.join(' · ');
   row.querySelector('.size').textContent=format(file.sizeBytes);
   const time=row.querySelector('.duration');
   if(valid(file.durationMs)) {
    time.textContent=duration(file.durationMs);
    time.title='Time from becoming the current chapter to confirmed export';
   }
   const anchor=row.querySelector('.anchor-label');
   if(label && time.textContent) {
    row.querySelector('.chapter-title').append(anchor);
    anchor.textContent=' · '+label;
   } else anchor.textContent=label;
   row.title=file.filename || '';
  }
  function append(file, animate) {
   const row=document.createElement('li');
   row.className='rail-row';
   fillRow(row,file);
   history.lastElementChild?.removeAttribute('data-newest');
   row.dataset.newest='';
   history.append(row);
   if(!animate || motion.matches) return null;
   return row.animate([{clipPath:'inset(0 0 100% 0)'},{clipPath:'inset(0 0 0 0)'}],
    {duration:320,easing:'cubic-bezier(.22,.7,.3,1)'});
  }
  function follow(entrance) {
   const start=port.scrollTop;
   const tick=()=>{
    const target=port.scrollHeight-port.clientHeight;
    const fraction=entrance && entrance.playState!=='finished'?
     entrance.effect.getComputedTiming().progress ?? 0:1;
    port.scrollTop=start+(target-start)*fraction;
    if(entrance?.playState==='running' || finalSlot.getAnimations().length) {
     followFrame=requestAnimationFrame(tick);
    }
   };
   tick();
  }
  function renderBatchCount(element, sum, missing, saved) {
   element.textContent=saved>0 && missing===saved?'Unavailable':numbers.format(sum);
   if(missing>0 && missing<saved) {
    const note=document.createElement('span');
    note.className='incomplete';
    note.textContent=`${numbers.format(missing)} chapter${missing===1?'':'s'} unavailable`;
    element.append(note);
   }
  }
  function render(run) {
   const active=run?.status==='running';
   renderClock(run);
   const files=run?.files || [];
   const complete=run?.status==='complete';
   const finalPinned=complete && files.length>1;
   const newRun=run?.id!==runId;
   if(newRun) void availability?.(run?.novel);
   track.hidden=files.length===0;
   container.dataset.state=run?.status || '';
   const message=run?.message || '';
   const headline=complete?'Export complete':message;
   if(status.textContent!==headline) status.textContent=headline;
   detail.textContent=complete?message:run?.total===null?'Current chapter + last':run?`Chapters ${run.selectionLabel || run.start}`:'';
   progress.max=run?.total ?? Math.max(run?.saved || 0,1);
   if(active && run.total===null) progress.removeAttribute('value');
   else progress.value=run?.saved || 0;
   count.textContent=run?.total!=null?`${run.saved} / ${run.total} exported`:
    `${run?.saved || 0} ${run?.saved===1?'chapter':'chapters'} exported`;
   if(action.dataset.action!==(active?'stop':'dismiss')) {
    action.dataset.action=active?'stop':'dismiss';
    action.classList.toggle('primary',!active);
    action.innerHTML=active?'Stop saving <kbd>Esc</kbd>':'Dismiss <kbd>Esc</kbd>';
   }
   if(!newRun && renderedCount===files.length && pinnedFinal===finalPinned) return;
   const saved=run?.saved || 0;
   let knownSizes=0,knownWords=0,knownImages=0,wordSum=0,imageSum=0;
   for(const file of files) {
    if(valid(file.sizeBytes)) knownSizes++;
    if(valid(file.wordCount)) {knownWords++;wordSum+=file.wordCount;}
    if(valid(file.imageCount)) {knownImages++;imageSum+=file.imageCount;}
   }
   const unknown=saved-knownSizes;
   total.textContent=`${format(run?.totalBytes || 0)} total${unknown>0?` · ${unknown} unavailable`:''}`;
   renderBatchCount(words,wordSum,saved-knownWords,saved);
   renderBatchCount(images,imageSum,saved-knownImages,saved);
   cancelAnimationFrame(followFrame);
   if(newRun) {
    following=true;
    pinnedFinal=false;
    renderedCount=0;
    history.replaceChildren();
    delete track.dataset.final;
    finalSlot.hidden=true;
    port.scrollTop=0;
   }
   const followLatest=following || atBottom();
   const end=files.length-(finalPinned?1:0);
   const previousEnd=renderedCount-(pinnedFinal?1:0);
   while(history.children.length>end) history.lastElementChild.remove();
   let entrance=null;
   for(let index=previousEnd;index<end;index++) {
    const animate=followLatest && index===end-1 && active && !newRun;
    entrance=append(files[index],animate);
   }
   if(finalPinned && (newRun || !pinnedFinal)) {
    fillRow(final,files.at(-1),'Last exported');
    finalSlot.hidden=false;
    finalSlot.getBoundingClientRect();
    track.dataset.final='';
   }
   if(followLatest) {
    following=true;
    follow(entrance);
   }
   runId=run?.id;
   renderedCount=files.length;
   pinnedFinal=finalPinned;
  }
  return {render};
 }
 return {addStyles,create,format,duration};
})();
