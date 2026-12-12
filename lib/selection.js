globalThis.DreamySelection = (() => {
 const limit=1000;
 function whole(value) {return Number.isSafeInteger(value) && value>=0;}
 function chapterFromUrl(raw) {
  try {
   const url=new URL(raw);
   const match=url.pathname.match(/^\/novel\/([^/]+)\/chapter\/(\d+)\/?$/);
   if(url.origin!=='https://dreamy-translations.com' || !match || !whole(Number(match[2]))) return null;
   return {novel:match[1],number:Number(match[2]),url:url.href};
  } catch {return null;}
 }
 function range(first,last) {
  if(!whole(first) || !whole(last)) throw Error('Enter whole chapter numbers starting at 0 or higher.');
  if(last<first) throw Error('The last chapter must be at or after the starting chapter.');
  if(last-first>=limit) throw Error('Choose up to 1000 chapters per run.');
  return Array.from({length:last-first+1},(_,i)=>first+i);
 }
 function describe(chapters) {
  const parts=[];
  for(let i=0;i<chapters.length;i++) {
   const first=chapters[i];let last=first;
   while(i+1<chapters.length && chapters[i+1]===last+1) last=chapters[++i];
   parts.push(first===last?String(first):`${first}–${last}`);
  }
  return parts.join(', ');
 }
 function parse(input,currentChapter) {
  const mode=input.mode ?? 'range';let chapters;
  if(mode==='current-last') {
   if(!whole(currentChapter)) throw Error('Open a numbered Dreamy Translations chapter first.');
   return {mode,chapters:null,first:currentChapter,label:`From chapter ${currentChapter}`};
  }
  if(mode==='range') chapters=range(input.first,input.last);
  else if(mode==='count' || mode==='current-count') {
   const useCurrent=mode==='current-count';
   const first=useCurrent?currentChapter:input.first;
   if(!whole(first)) {
    if(useCurrent) throw Error('Open a numbered Dreamy Translations chapter first.');
    throw Error('Enter a whole starting chapter of 0 or higher.');
   }
   const min=useCurrent?0:1;
   const max=useCurrent?limit-1:limit;
   if(!Number.isSafeInteger(input.count) || input.count<min || input.count>max) {
    throw Error(useCurrent?'Enter 0 to 999 additional chapters.':'Enter a chapter count from 1 to 1000.');
   }
   chapters=range(first,first+(input.count-min));
  } else if(mode==='custom') {
   if(typeof input.list!=='string' || !input.list.trim()) throw Error('Enter chapters such as 1,2,4,7-10,20-40.');
   if(input.list.length>10000) throw Error('The chapter list is too long. Choose up to 1000 chapters.');
   const selected=new Set();
   for(const part of input.list.split(',')) {
    const match=part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if(!match) throw Error('Use chapter numbers or ranges separated by commas, such as 1,2,4,7-10.');
    const first=Number(match[1]),last=match[2]===undefined?first:Number(match[2]);
    for(const number of range(first,last)) {
     selected.add(number);
     if(selected.size>limit) throw Error('Choose up to 1000 chapters per run.');
    }
   }
   chapters=[...selected].sort((a,b)=>a-b);
  } else throw Error('Choose a chapter selection option.');
  const description=describe(chapters);
  return {mode,chapters,description,label:description.length>110?description.slice(0,107)+'…':description};
 }
 return {parse,chapterFromUrl};
})();
if(typeof module!=='undefined') module.exports=globalThis.DreamySelection;
