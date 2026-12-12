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
(async()=>{
 const state=await dreamyApp.state();
 el('version').textContent='Desktop version '+state.version;
 el('folder').textContent=state.outDir;el('folder').title=state.outDir;
 readerUrl=state.readerUrl || '';
 el('where').textContent=readerUrl;
 readCurrentChapter();
 render(state.run);
})();
