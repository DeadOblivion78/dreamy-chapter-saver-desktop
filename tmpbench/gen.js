// makes: small/ (single chapters modelled on a real saved chapter: 12 KB text + 2 images, ~360 KB) and large/ (100 chapter volumes)
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const JSZip=require('../vendor/fork/jszip.js');
const words=Array.from({length:3000},()=>crypto.randomBytes(4).toString('hex').slice(0,2+Math.random()*6|0));
const para=()=>'<p>'+Array.from({length:60},()=>words[Math.random()*3000|0]).join(' ')+'</p>';
async function book(file,chapters,images,imgSize,n){
 const z=new JSZip();z.file('mimetype','application/epub+zip',{compression:'STORE'});
 z.file('META-INF/container.xml','<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>');
 const T=i=>`Test Novel - Chapter ${n+i}: The Title (1) - Dreamy Translations`;
 let items='',nav='',ncx='';
 for(let i=0;i<chapters;i++){z.file(`OEBPS/pages/c${i}.xhtml`,`<html><head><title>${T(i)}</title></head><body><h1>${T(i)}</h1>${Array.from({length:30},para).join('\n')}</body></html>`);
  items+=`<item id="c${i}" href="pages/c${i}.xhtml" media-type="application/xhtml+xml"/>`;nav+=`<li><a href="pages/c${i}.xhtml">${T(i)}</a></li>`;ncx+=`<navPoint><navLabel><text>${T(i)}</text></navLabel></navPoint>`;}
 for(let i=0;i<images;i++) z.file(`OEBPS/images/i${i}.webp`,crypto.randomBytes(imgSize));
 z.file('OEBPS/toc.xhtml',`<nav>${nav}</nav>`);z.file('OEBPS/toc.ncx',`<ncx><docTitle><text>${T(0)}</text></docTitle>${ncx}</ncx>`);
 z.file('OEBPS/content.opf',`<package><metadata><dc:title>${T(0)}</dc:title></metadata><manifest><item id="nav" properties="nav" href="toc.xhtml" media-type="application/xhtml+xml"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${items}</manifest></package>`);
 fs.writeFileSync(file,await z.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));}
(async()=>{fs.mkdirSync('small',{recursive:true});fs.mkdirSync('large',{recursive:true});
 for(let i=0;i<400;i++) await book(`small/b${String(i).padStart(4,'0')}.epub`,1,2,175000,i+1);
 for(let i=0;i<16;i++) await book(`large/v${i}.epub`,100,20,300000,i*100+1);
})();
