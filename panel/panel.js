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
  const on=titlePlaces.filter(place=>state.titles[place]!==false).length;
  el('titles-count').textContent=`· ${on} of ${titlePlaces.length} on`;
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
// ---- shorten titles in existing EPUBs ----
let epubBusy=false;
function plural(n,word) {return `${n} ${word}${n===1?'':'s'}`;}
async function epubPreviewNow() {
 el('epub-result').textContent='';
 el('epub-summary').textContent='Checking…';
 el('epub-examples').replaceChildren();
 const preview=await dreamyApp.epubPreview();
 if(preview?.error) {el('epub-summary').textContent=preview.error;return;}
 const bits=[`${preview.willChange} of ${plural(preview.total,'EPUB')} would change`];
 if(preview.unchanged) bits.push(`${preview.unchanged} already fine`);
 if(preview.failedCount) bits.push(`${preview.failedCount} could not be read`);
 el('epub-summary').textContent=bits.join(' · ')+'.';
 el('epub-examples').replaceChildren(...preview.examples.map(example=>{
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
async function epubFound(found) {
 if(!found || found.cancelled) return;
 if(found.error) {el('epub-result').textContent=found.error;return;}
 el('epub-section').open=true;
 el('epub-count').textContent=found.count?`· ${plural(found.count,'EPUB')} chosen`:'';
 el('epub-found').hidden=found.count===0;
 el('epub-folder').textContent='Copies go to: '+found.folder;
 if(found.count===0) {el('epub-result').textContent='No EPUB files found there.';return;}
 await epubPreviewNow();
}
el('epub-pick').addEventListener('click',async()=>epubFound(await dreamyApp.epubPickFiles()));
el('epub-scan').addEventListener('click',async()=>epubFound(await dreamyApp.epubPickFolder()));
for(const type of ['dragenter','dragover']) document.addEventListener(type,event=>{
 if(!event.dataTransfer?.types?.includes('Files')) return;
 event.preventDefault();el('epub-drop').classList.add('over');
});
for(const type of ['dragleave','dragend']) document.addEventListener(type,event=>{
 if(event.relatedTarget===null || type==='dragend') el('epub-drop').classList.remove('over');
});
document.addEventListener('drop',async event=>{
 event.preventDefault();el('epub-drop').classList.remove('over');
 const paths=dreamyApp.pathsFor(event.dataTransfer?.files);
 if(!paths.length) {el('epub-section').open=true;el('epub-result').textContent='Could not read the dropped items. Use Choose EPUBs… instead.';return;}
 await epubFound(await dreamyApp.epubCollect(paths));
});
dreamyApp.onEpubProgress(({done,total})=>{if(epubBusy) el('epub-result').textContent=`Working… ${done} of ${total}`;});
el('epub-apply').addEventListener('click',async()=>{
 if(epubBusy) return;
 const mode=document.querySelector('input[name="epub-mode"]:checked').value;
 epubBusy=true;el('epub-apply').disabled=true;el('epub-result').textContent='Working…';
 try {
  const result=await dreamyApp.epubApply(mode);
  if(result?.cancelled) {el('epub-result').textContent='Cancelled. Nothing was changed.';}
  else if(result?.error) {el('epub-result').textContent=result.error;}
  else {
   const bits=[`${plural(result.converted,'EPUB')} ${mode==='copy'?'saved as copies':'updated'}`];
   if(result.unchanged) bits.push(`${result.unchanged} left as they were`);
   if(result.failedCount) bits.push(`${result.failedCount} failed (${result.failed.slice(0,3).map(item=>item.name+': '+item.error).join('; ')})`);
   el('epub-result').textContent=bits.join(' · ')+'.';
   if(mode==='replace') {el('epub-found').hidden=true;el('epub-count').textContent='';}
  }
 } catch(error) {el('epub-result').textContent=error.message;}
 finally {epubBusy=false;el('epub-apply').disabled=false;}
});
el('epub-open').addEventListener('click',()=>dreamyApp.epubOpenFolder());
// Changing a titles switch changes what the preview says.
for(const place of ['fileName','heading','toc','bookTitle']) el('title-'+place).addEventListener('change',()=>{
 if(!el('epub-found').hidden && !epubBusy) setTimeout(epubPreviewNow,150);
});

(async()=>{
 const state=await dreamyApp.state();
 renderStyles(state);
 el('version').textContent='Desktop version '+state.version;
 el('folder').textContent=state.outDir;el('folder').title=state.outDir;
 readerUrl=state.readerUrl || '';
 el('where').textContent=readerUrl;
 readCurrentChapter();
 render(state.run);
})();
