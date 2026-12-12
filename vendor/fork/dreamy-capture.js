// Keep immediate captures in the same isolated tab world as the EPUB builder.
// Only a small status response crosses Chrome's message channel.
globalThis.DreamyCapture = (() => {
 let pending=null;
 function stage(jobId,chapter) {
  const hasContent=!!chapter.content?.trim();
  pending=hasContent && !chapter.droppedImages?.length?{jobId,chapter}:null;
  return {dreamyLocalCapture:true,hasContent,readerModeFailed:!!chapter.readerModeFailed,droppedImages:chapter.droppedImages || []};
 }
 function take(jobId) {
  if(!pending || pending.jobId!==jobId) return null;
  const chapter=pending.chapter;pending=null;return chapter;
 }
 function clear() {pending=null;}
 return {stage,take,clear};
})();
