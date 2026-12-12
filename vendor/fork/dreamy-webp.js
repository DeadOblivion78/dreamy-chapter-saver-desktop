// Encode one image at a time to avoid holding several large canvases at once.
globalThis.DreamyWebP = (() => {
 function animatedPng(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  for(let offset=8;offset+12<=bytes.length;) {
   const length=view.getUint32(offset);
   if(length>bytes.length-offset-12) return true;
   const type=String.fromCharCode(...bytes.subarray(offset+4,offset+8));
   if(type==='acTL') return true;
   if(type==='IDAT' || type==='IEND') return false;
   offset+=length+12;
  }
  return false;
 }
 function bytesFromBase64(data) {
  const binary=atob(data),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
  return bytes;
 }
 async function convert(image) {
  let bitmap=null,canvas=null;
  try {
   // GIF/APNG animations, SVG vectors, and existing WebP are retained.
   const extension=getFileExtension(image.filename);
   if(extension!=='png' && extension!=='jpeg') return image;
   const bytes=bytesFromBase64(image.data),actual=sniffImageExtension(bytes.buffer);
   if(actual!=='png' && actual!=='jpg') return image;
   if(actual==='png' && animatedPng(bytes)) return image;
   bitmap=await createImageBitmap(new Blob([bytes],{type:actual==='png'?'image/png':'image/jpeg'}));
   canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
   const context=canvas.getContext('2d');
   if(!context) return image;
   context.drawImage(bitmap,0,0);
   const blob=await canvas.convertToBlob({type:'image/webp',quality:0.9});
   if(blob.type!=='image/webp' || !blob.size || blob.size>=bytes.length) return image;
   return {filename:image.filename+'.webp',data:base64ArrayBuffer(await blob.arrayBuffer())};
  } catch(error) {
   console.log('WebP conversion skipped; keeping the original image:',image.filename,error.message);
   return image;
  } finally {
   bitmap?.close();
   if(canvas) {canvas.width=0;canvas.height=0;}
  }
 }
 async function optimize(images,content,style) {
  const converted=[];
  for(const image of images) {
   const next=await convert(image);
   if(next.filename!==image.filename) {
    const before='../images/'+image.filename,after='../images/'+next.filename;
    content=content.replaceAll(before,after);
    if(typeof style==='string') style=style.replaceAll(before,after);
   }
   converted.push(next);
  }
  return {images:converted,content,style};
 }
 return {convert,optimize};
})();
