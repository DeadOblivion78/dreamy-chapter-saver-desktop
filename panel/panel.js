const el=id=>document.getElementById(id);
let current=null;
let currentChapter=null;
let showingProgress=false;
let readerUrl='';
DreamyProgress.addStyles(document.head);
const progressView=DreamyProgress.create(el('activity'),actOnProgress);
const saved=(()=>{try {return JSON.parse(localStorage.getItem('dreamy-options')||'{}');} catch {return {};}})();
if(['1','2','3','4','6','8'].includes(String(saved.parallel))) el('parallel').value=String(saved.parallel);
if(typeof saved.skipExtras==='boolean') el('skip-extras').checked=saved.skipExtras;
if(typeof saved.webp==='boolean') el('webp').checked=saved.webp;
function remember() {
 localStorage.setItem('dreamy-options',JSON.stringify({parallel:Number(el('parallel').value),skipExtras:el('skip-extras').checked,webp:el('webp').checked}));
}
function describeParallel() {
 const n=Number(el('parallel').value);
 el('parallel-note').textContent=n===1?'One chapter at a time in the visible page.':`Loads and exports ${n} chapters at the same time in hidden pages. The site may record visits to chapters loaded ahead, even if you stop early.`;
}
el('parallel').addEventListener('change',()=>{describeParallel();remember();});
el('skip-extras').addEventListener('change',remember);
el('webp').addEventListener('change',remember);
describeParallel();
function selectionInput() {
 const mode=el('mode').value;
 const countField=mode==='current-count'?'additional-amount':'amount';
 return {mode,first:el('first').valueAsNumber,last:el('last').valueAsNumber,count:el(countField).valueAsNumber,list:el('list').value};
}
function previewRange() {
 try {
  const input=selectionInput();
  if(['current-count','current-last'].includes(input.mode) && !currentChapter) {
   el('range').textContent='Open a numbered chapter in the page on the right.';
   el('range').removeAttribute('title');
   return;
  }
  const selected=DreamySelection.parse(input,currentChapter?.number),count=selected.chapters?.length;
  el('range').textContent=count===undefined?`${selected.label} through the last available chapter`:`Chapters ${selected.label} · ${count} EPUB${count===1?'':'s'}`;
  el('range').title=selected.description;
 } catch(error) {el('range').textContent=error.message;el('range').removeAttribute('title');}
}
function chooseMode() {
 const mode=el('mode').value;
 const useCurrent=mode==='current-count' || mode==='current-last';
 for(const [id,show] of [['first-fields',mode==='range' || mode==='count'],['last-fields',mode==='range'],['count-fields',mode==='count'],['current-count-fields',mode==='current-count'],['custom-fields',mode==='custom']]) {
  el(id).hidden=!show;
  el(id).querySelectorAll('input,textarea').forEach(field=>field.disabled=!show);
 }
 el('selection-help').textContent=mode==='custom'?'Use commas and inclusive ranges, such as 1,2,4,7-10. Chapters save in ascending order; duplicates save once.':useCurrent?'Enter 0 to save only the chapter you’re viewing.':mode==='count'?'The starting chapter counts as the first chapter. Start 0 with an amount of 3 saves 0, 1, and 2.':'The starting and last chapters are both included.';
 el('selection-help').hidden=mode==='current-last';
 el('error').textContent='';
 previewRange();
 readCurrentChapter();
}
function readCurrentChapter() {
 currentChapter=DreamySelection.chapterFromUrl(readerUrl) ?? undefined;
 el('reading').hidden=!currentChapter;
 el('reading-chapter').textContent=currentChapter?`Chapter ${currentChapter.number}`:'';
 previewRange();
}
el('mode').addEventListener('change',chooseMode);
for(const id of ['first','last','amount','additional-amount','list']) el(id).addEventListener('input',previewRange);
chooseMode();
function setNavigation(info) {
 const running=current?.status==='running';
 el('back').disabled=running || !info?.canGoBack;
 el('forward').disabled=running || !info?.canGoForward;
 el('reload').disabled=running;
 el('home').disabled=running;
}
let lastInfo=null;
function render(run) {
 const opening=run?.status==='running' && !showingProgress;
 const cleared=current && !run;
 if(run?.status==='running') showingProgress=true;
 if(!run) showingProgress=false;
 current=run;
 setNavigation(lastInfo);
 el('form').hidden=showingProgress;
 el('activity').hidden=!showingProgress;
 el('view-export').hidden=!run || showingProgress;
 if(showingProgress || !run) progressView.render(run);
 if(opening) el('stop').focus({preventScroll:true});
 if(cleared) readCurrentChapter();
}
el('form').addEventListener('submit',async event=>{
 event.preventDefault();el('error').textContent='';el('start').disabled=true;
 try {
  const result=await dreamyApp.start({parallel:Number(el('parallel').value),skipExtras:el('skip-extras').checked,...selectionInput(),webp:el('webp').checked,loadDelay:Number(el('load').value),saveDelay:Number(el('after').value)});
  if(result?.error) el('error').textContent=result.error;
 } catch(error) {el('error').textContent=error.message;}
 finally {el('start').disabled=false;}
});
async function actOnProgress() {
 if(current?.status==='running') {
  try {await dreamyApp.stop(current.id);} catch {}
 } else {
  showingProgress=false;
  render(current);
  readCurrentChapter();
  el('start').focus();
 }
}
el('view-export').addEventListener('click',()=>{
 showingProgress=true;
 render(current);
 el('stop').focus();
});
window.addEventListener('keydown',event=>{
 if(event.key==='Escape' && !event.repeat && showingProgress) {
  event.preventDefault();
  actOnProgress();
 }
});
dreamyApp.onRun(run=>render(run));
dreamyApp.onReader(info=>{
 lastInfo=info;
 readerUrl=info.url;
 el('where').textContent=info.title || info.url;
 el('where').title=info.url;
 setNavigation(info);
 readCurrentChapter();
});
for(const [id,action] of [['back','back'],['forward','forward'],['reload','reload'],['home','home']]) {
 el(id).addEventListener('click',()=>dreamyApp.nav(action));
}
el('choose').addEventListener('click',async()=>{
 const result=await dreamyApp.chooseDir();
 if(result?.outDir) {el('folder').textContent=result.outDir;el('folder').title=result.outDir;}
});
el('open-folder').addEventListener('click',async()=>{
 const result=await dreamyApp.openDir();
 if(result?.error) el('error').textContent=result.error;
});
function renderStyles(state) {
 if(!state || !Array.isArray(state.styles)) return;
 const list=el('styles-list');
 list.replaceChildren(...state.styles.map(style=>{
  const item=document.createElement('li');
  const label=document.createElement('label');
  label.title=style.description || '';
  const box=document.createElement('input');
  box.type='checkbox';box.checked=style.enabled;
  box.addEventListener('change',async()=>{
   const result=await dreamyApp.toggleStyle(style.id,box.checked);
   if(result?.error) {el('styles-note').textContent=result.error;box.checked=!box.checked;}
   else renderStyles(result);
  });
  const tag=document.createElement('span');tag.className='tag';tag.textContent=style.scope==='site'?'site':(style.tags||[])[0]||'';
  label.append(box,document.createTextNode(style.title),tag);
  item.append(label);
  return item;
 }));
 const on=state.styles.filter(style=>style.enabled).length;
 el('styles-count').textContent=`· ${on} of ${state.styles.length} on`;
 el('include-style').checked=!!state.includeStyle;
 el('reader-mode').checked=!!state.readerMode;
 el('stop-empty').checked=state.stopOnEmpty!==false;
 if(state.titles) {
  for(const place of titlePlaces) el('title-'+place).checked=state.titles[place]!==false;
  showTitlePlaces();
 }
}
const titlePlaces=['fileName','heading','toc','bookTitle'];
for(const place of titlePlaces) {
 el('title-'+place).addEventListener('change',async()=>{
  const result=await dreamyApp.styleOptions({titles:{[place]:el('title-'+place).checked}});
  if(result?.error) {el('error').textContent=result.error;el('title-'+place).checked=!el('title-'+place).checked;}
  else renderStyles(result);
 });
}
for(const [id,key] of [['include-style','includeStyle'],['reader-mode','readerMode'],['stop-empty','stopOnEmpty']]) {
 el(id).addEventListener('change',async()=>{
  const result=await dreamyApp.styleOptions({[key]:el(id).checked});
  if(result?.error) el('styles-note').textContent=result.error; else renderStyles(result);
 });
}
el('import-styles').addEventListener('click',async()=>{
 const result=await dreamyApp.importStyles();
 if(result?.error) {el('styles-note').textContent=result.error;return;}
 renderStyles(result);
 el('styles-note').textContent=result?.imported?`Imported ${result.imported} styles.${result.stripped?` Remote links were removed from ${result.stripped}.`:''}`:'';
});
el('reset-styles').addEventListener('click',async()=>{
 const result=await dreamyApp.resetStyles();
 if(result?.error) {el('styles-note').textContent=result.error;return;}
 renderStyles(result);
 el('styles-note').textContent='Back to the styles this app shipped with.';
});
// ---- tabs ----
function showTab(name) {
 if(!['save','epubs','settings'].includes(name)) name='save';
 for(const button of document.querySelectorAll('#tabs button')) button.setAttribute('aria-selected',String(button.dataset.tab===name));
 for(const pane of document.querySelectorAll('section[data-pane]')) pane.hidden=pane.dataset.pane!==name;
 el('save-footer').hidden=name!=='save';
 try {localStorage.setItem('dreamy-tab',name);} catch {}
}
for(const button of document.querySelectorAll('#tabs button')) button.addEventListener('click',()=>showTab(button.dataset.tab));
showTab((()=>{try {return localStorage.getItem('dreamy-tab');} catch {return 'save';}})());

// ---- progress bars ----
function makeBar(host) {
 host.innerHTML='<div class="pbar-head"><span class="pbar-label"></span><span class="pbar-count"></span></div><div class="pbar-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="pbar-fill"></div></div><div class="pbar-file"></div>';
 const label=host.querySelector('.pbar-label'),count=host.querySelector('.pbar-count'),track=host.querySelector('.pbar-track'),fill=host.querySelector('.pbar-fill'),file=host.querySelector('.pbar-file');
 let hideTimer=0,raf=0,pending=null;
 const paint=()=>{
  raf=0;const p=pending;if(!p) return;pending=null;
  if(p.label!==undefined) label.textContent=p.label;
  if(p.count!==undefined) count.textContent=p.count;
  if(p.file!==undefined) {file.textContent=p.file;file.title=p.file;}
  if(p.fraction!==undefined) {fill.style.transform=`scaleX(${p.fraction})`;track.setAttribute('aria-valuenow',String(Math.round(p.fraction*100)));}
 };
 const set=part=>{pending={...pending,...part};if(!raf) raf=requestAnimationFrame(paint);};
 return {
  // total unknown: a sliding bar (mode 'wait'); known: fills smoothly
  start(text,{wait=false,total}={}) {
   clearTimeout(hideTimer);
   host.dataset.state='active';host.dataset.mode=wait?'wait':'fill';
   fill.style.transform='scaleX(0)';
   host.hidden=false;void host.offsetWidth;host.classList.add('shown');
   set({label:text,count:wait?'':`0 of ${total??0}`,file:'',fraction:0});
  },
  tick({done,total,found,current,text}) {
   if(host.hidden) this.start(text||'Working…',{wait:total===undefined,total});
   const part={file:current||''};
   if(total!==undefined && total>0) {part.fraction=Math.min(1,done/total);part.count=`${done} of ${total}`;}
   else if(found!==undefined) part.count=`${found} found`;
   if(text) part.label=text;
   set(part);
  },
  finish(text,{keep=0,state='done'}={}) {
   host.dataset.state=state;host.dataset.mode='fill';
   set({label:text,fraction:1,file:''});
   clearTimeout(hideTimer);
   hideTimer=setTimeout(()=>this.hide(),keep);
  },
  hide() {host.classList.remove('shown');clearTimeout(hideTimer);hideTimer=setTimeout(()=>{if(!host.classList.contains('shown')) host.hidden=true;},260);},
  stay() {clearTimeout(hideTimer);}
 };
}
const bars={scan:makeBar(el('bar-scan')),check:makeBar(el('bar-check')),apply:makeBar(el('bar-apply'))};
dreamyApp.onEpubProgress(msg=>{
 const bar=bars[msg.stage];if(!bar) return;
 if(msg.stage==='scan') {
  if(msg.phase==='start') bar.start(msg.sources>1?`Looking for EPUBs in ${msg.sources} folders…`:'Looking for EPUBs…',{wait:true});
  else if(msg.phase==='tick') bar.tick({found:msg.found,current:msg.current,text:undefined});
  else bar.finish(msg.found?`Found ${plural(msg.found,'EPUB')}`:'No EPUBs found',{keep:1400});
 } else if(msg.stage==='check') {
  if(msg.phase==='start') {if(msg.total) bar.start('Checking titles…',{total:msg.total});}
  else if(msg.phase==='tick') bar.tick(msg);
  else bar.finish('Checked all titles',{keep:700});
 } else if(msg.stage==='apply') {
  if(msg.phase==='start') bar.start(document.querySelector('input[name="epub-mode"]:checked').value==='copy'?'Saving shortened copies…':'Replacing originals…',{total:msg.total});
  else if(msg.phase==='tick') bar.tick(msg);
  else bar.finish(msg.failed?`Done, ${plural(msg.failed,'book')} failed`:'All done',{keep:6000,state:msg.failed?'error':'done'});
 }
});

// ---- shorten titles in existing EPUBs ----
let epubBusy=false;
let epubTotal=0;
function plural(n,word) {return `${n} ${word}${n===1?'':'s'}`;}
const placeNames={fileName:'File name',heading:'Chapter heading',toc:'Table of contents',bookTitle:'Book title'};
function showTitlePlaces() {
 const on=titlePlaces.filter(place=>el('title-'+place).checked).map(place=>placeNames[place]);
 el('epub-places').textContent=on.length?`Will shorten: ${on.join(', ')}.`:'Nothing is switched on, so nothing will change.';
}
function renderEpubState(state) {
 if(!state || state.error) {if(state?.error) el('epub-result').textContent=state.error;return;}
 epubTotal=state.total;
 const list=el('epub-sources');
 list.hidden=state.sources.length===0;
 list.replaceChildren(...state.sources.map(source=>{
  const item=document.createElement('li');
  const name=document.createElement('span');name.className='name';
  const parts=source.path.split(/[\\/]/).filter(Boolean);
  name.textContent=(source.kind==='folder'?'📁 ':'📄 ')+(parts.pop()||source.path);
  name.title=source.path;
  const where=document.createElement('small');where.className='muted';where.textContent=parts.length?' in '+parts.slice(-2).join('/'):'';
  name.append(where);
  const count=document.createElement('span');count.className='count';count.textContent=source.kind==='folder'?plural(source.count,'EPUB'):'';
  const remove=document.createElement('button');remove.type='button';remove.textContent='✕';remove.title='Remove';remove.setAttribute('aria-label','Remove '+source.path);
  remove.addEventListener('click',async()=>{if(epubBusy) return;renderEpubState(await dreamyApp.epubRemove(source.path));epubPreviewNow();});
  item.append(name,count,remove);
  return item;
 }));
 el('epub-total-row').hidden=state.sources.length===0;
 el('epub-total').textContent=plural(state.total,'EPUB')+' found';
 el('epub-folder').textContent=state.dest;
 el('epub-folder').title=state.dest;
 if(state.total===0) {
  el('epub-summary').textContent=state.sources.length?'No EPUB files found in what you added.':'';
  el('epub-examples').replaceChildren();
  el('epub-apply').disabled=true;
 }
}
async function epubPreviewNow() {
 el('epub-result').textContent='';
 if(epubTotal===0) {el('epub-summary').textContent='';el('epub-examples').replaceChildren();el('epub-apply').disabled=true;return;}
 el('epub-summary').textContent='';
 el('epub-examples').replaceChildren();
 const preview=await dreamyApp.epubPreview();
 if(preview?.stale) return;
 if(preview?.error) {el('epub-summary').textContent=preview.error;return;}
 const bits=[`${preview.willChange} of ${plural(preview.total,'EPUB')} would change`];
 if(preview.unchanged) bits.push(`${preview.unchanged} already fine`);
 if(preview.failedCount) bits.push(`${preview.failedCount} could not be read`);
 el('epub-summary').textContent=bits.join(' · ')+'.';
 el('epub-examples').replaceChildren(...preview.examples.slice(0,3).map(example=>{
  const item=document.createElement('li');
  const before=document.createElement('span');before.textContent=example.before;
  const arrow=document.createTextNode(' → ');
  const after=document.createElement('b');after.textContent=example.after;
  item.append(before,arrow,after);
  if(example.fileAfter!==example.fileBefore) {
   const file=document.createElement('div');file.textContent='File: '+example.fileAfter;item.append(file);
  }
  return item;
 }));
 el('epub-apply').disabled=preview.willChange===0;
}
async function epubAdded(state) {
 if(!state || state.cancelled) return;
 showTab('epubs');
 renderEpubState(state);
 await epubPreviewNow();
}
el('epub-scan').addEventListener('click',async()=>epubAdded(await dreamyApp.epubPickFolder()));
el('epub-pick').addEventListener('click',async()=>epubAdded(await dreamyApp.epubPickFiles()));
el('epub-clear').addEventListener('click',async()=>{if(epubBusy) return;renderEpubState(await dreamyApp.epubClear());epubPreviewNow();});
el('epub-dest').addEventListener('click',async()=>{const state=await dreamyApp.epubChooseDest();if(state && !state.cancelled) {renderEpubState(state);epubPreviewNow();}});
el('epub-change-titles').addEventListener('click',()=>showTab('settings'));
function syncEpubMode() {
 const copy=document.querySelector('input[name="epub-mode"]:checked').value==='copy';
 el('epub-dest-box').hidden=!copy;
 el('epub-apply').textContent=copy?'Save shortened copies':'Replace originals…';
}
for(const radio of document.querySelectorAll('input[name="epub-mode"]')) radio.addEventListener('change',syncEpubMode);
syncEpubMode();
for(const type of ['dragenter','dragover']) document.addEventListener(type,event=>{
 if(!event.dataTransfer?.types?.includes('Files')) return;
 event.preventDefault();showTab('epubs');el('epub-drop').classList.add('over');
});
for(const type of ['dragleave','dragend']) document.addEventListener(type,event=>{
 if(event.relatedTarget===null || type==='dragend') el('epub-drop').classList.remove('over');
});
document.addEventListener('drop',async event=>{
 event.preventDefault();el('epub-drop').classList.remove('over');
 const paths=dreamyApp.pathsFor(event.dataTransfer?.files);
 showTab('epubs');
 if(!paths.length) {el('epub-result').textContent='Could not read the dropped items. Use Add folders… instead.';return;}
 await epubAdded(await dreamyApp.epubAdd(paths));
});
el('epub-apply').addEventListener('click',async()=>{
 if(epubBusy) return;
 const mode=document.querySelector('input[name="epub-mode"]:checked').value;
 epubBusy=true;el('epub-apply').disabled=true;el('epub-result').textContent='';
 try {
  const result=await dreamyApp.epubApply(mode);
  if(result?.cancelled) {el('epub-result').textContent='Cancelled. Nothing was changed.';}
  else if(result?.error) {el('epub-result').textContent=result.error;}
  else {
   const bits=[`${plural(result.converted,'EPUB')} ${mode==='copy'?'saved as copies':'updated'}`];
   if(result.unchanged) bits.push(`${result.unchanged} left as they were`);
   if(result.failedCount) bits.push(`${result.failedCount} failed (${result.failed.slice(0,3).map(item=>item.name+': '+item.error).join('; ')})`);
   el('epub-result').textContent=bits.join(' · ')+'.';
   if(mode==='replace') {renderEpubState(await dreamyApp.epubState());el('epub-summary').textContent='';el('epub-examples').replaceChildren();}
  }
 } catch(error) {el('epub-result').textContent=error.message;}
 finally {epubBusy=false;el('epub-apply').disabled=mode==='replace';}
});
el('epub-open').addEventListener('click',()=>dreamyApp.epubOpenFolder());
// Changing a titles switch changes what the preview says.
for(const place of titlePlaces) el('title-'+place).addEventListener('change',()=>{
 showTitlePlaces();
 if(epubTotal && !epubBusy) setTimeout(epubPreviewNow,150);
});

// ---- updates ----
function renderUpdate(u) {
 if(!u) return;
 const text={
  unavailable:u.message,
  idle:u.message||`You have version ${u.current}.`,
  checking:'Checking for updates…',
  latest:`You have the latest version (${u.current}).`,
  available:`Version ${u.version} is available (you have ${u.current}).`,
  downloading:`Downloading version ${u.version||''}… ${u.percent||0}%`,
  ready:u.small?`Version ${u.version} is ready. Restart to use it now, or get it the next time you open the app.`:`Version ${u.version} is ready. It installs when you restart or quit.`,
  error:`Could not update: ${u.message}`
 }[u.status]||'';
 el('update-status').textContent=text;
 el('update-bar').hidden=u.status!=='downloading';
 el('update-bar').firstElementChild.style.width=(u.percent||0)+'%';
 el('update-install').hidden=u.status!=='ready';
 el('update-download').hidden=!(u.status==='available' && !u.selfInstall);
 el('update-check').disabled=['checking','downloading','unavailable'].includes(u.status);
}
dreamyApp.onUpdate(renderUpdate);
el('update-check').addEventListener('click',async()=>{const r=await dreamyApp.updateCheck();if(r&&r.status)renderUpdate(r);});
el('update-install').addEventListener('click',async()=>{const r=await dreamyApp.updateInstall();if(r&&r.busy)el('update-status').textContent='Something is still being saved. The app asks again when it is done.';});
el('update-download').addEventListener('click',()=>dreamyApp.updateDownload());
el('update-auto').addEventListener('change',e=>dreamyApp.updateAuto(e.target.checked));

(async()=>{
 const state=await dreamyApp.state();
 renderUpdate(state.update);
 el('update-auto').checked=state.autoUpdate!==false;
 renderStyles(state);
 el('version').textContent='Desktop version '+state.version;
 el('folder').textContent=state.outDir;el('folder').title=state.outDir;
 readerUrl=state.readerUrl || '';
 el('where').textContent=readerUrl;
 readCurrentChapter();
 render(state.run);
 renderEpubState(await dreamyApp.epubState());
})();
