// Read only the public listing. Never execute scripts from the overview.
globalThis.DreamyAvailability = (() => {
 function parse(html, slug) {
  const chunks=[];
  for(const match of html.matchAll(/self\.__next_f\.push\((.*?)\)\s*;?\s*<\/script>/gs)) {
   try {
    const [kind,text]=JSON.parse(match[1]);
    if(kind===1 && typeof text==='string') chunks.push(text);
   } catch { /* unrelated script */ }
  }
  for(const line of chunks.join('').split('\n')) {
   if(!line.includes('"chapters":')) continue;
   let record;
   try {record=JSON.parse(line.slice(line.indexOf(':')+1));} catch {continue;}
   const {project,chapters}=record?.[3] || {};
   if(project?.slug!==slug || !Array.isArray(chapters) || !chapters.length ||
      chapters.length!==project.total_chapters) continue;
   let free=null,premium=null;
   const seen=new Set();
   for(const row of chapters) {
    const index=row?.index;
    if(!Number.isSafeInteger(index) || index<0 || seen.has(index) || typeof row.free!=='boolean') return null;
    seen.add(index);
    if(row.free) free=Math.max(index,free ?? 0);
    else premium=Math.max(index,premium ?? 0);
   }
   return {free,premium,completed:project.completed===true && premium===null};
  }
  return null;
 }
 function bind(box) {
  let pending;
  return async function update(slug) {
   pending?.abort();
   box.hidden=!slug;
   if(!slug) return;
   const request=pending=new AbortController();
   const timer=setTimeout(()=>request.abort(),10000);
   const [free,other]=box.querySelectorAll('dd');
   const label=box.querySelectorAll('dt')[1];
   label.textContent='Latest premium';
   free.textContent=other.textContent='Checking…';
   delete box.dataset.complete;
   try {
    if(!/^[\w-]+$/.test(slug)) throw Error();
    // The desktop app reads the public listing from its main process; the
    // panel page itself is not allowed to contact the site.
    const data=await globalThis.dreamyApp.availability(slug);
    if(pending!==request) return;
    if(!data) throw Error();
    const chapter=n=>n===null?'None':'Ch. '+n;
    free.textContent=chapter(data.free);
    if(data.completed) {
     label.textContent='Novel status';
     other.textContent='Novel completed';
     box.dataset.complete='';
    } else other.textContent=chapter(data.premium);
   } catch {
    if(pending===request) free.textContent=other.textContent='Unavailable';
   } finally {clearTimeout(timer);}
  };
 }
 return {parse,bind};
})();
if(typeof module!=='undefined') module.exports=globalThis.DreamyAvailability;
