const T=require('../lib/epub-titles.js');const {createEpubPool,inOrder}=require('../lib/epub-pool.js');const fs=require('fs');const os=require('os');
const titles={fileName:true,heading:true,toc:true,bookTitle:true};console.log(os.cpus()[0].model,os.availableParallelism());
(async()=>{for(const d of ['small','large']){const f=fs.readdirSync(d).map(x=>d+'/'+x);
const out=()=>{fs.rmSync('o',{recursive:true,force:true});fs.mkdirSync('o');};out();
let t=Date.now(),i=0,w=0,n=0;await Promise.all([0,1,2,3].map(async()=>{while(i<f.length) await T.plan(f[i++],titles);}));const p=Date.now()-t;
t=Date.now();for(const x of f){const b=await T.build(x,titles);const q=performance.now();fs.writeFileSync('o/'+n++,b.buffer);w+=performance.now()-q;}
console.log('BEFORE',d,f.length,'check',p,'save',Date.now()-t,'of which write',Math.round(w));
for(const size of [1,2,3,4]){out();const pool=createEpubPool({size});const each=(k,take)=>inOrder(f,{ahead:size*4,budget:1e9,sizeOf:x=>fs.promises.stat(x).then(s=>s.size),start:x=>pool[k](x,titles),take});
t=Date.now();await each('plan',(i,r)=>{if(r.error)throw r.error;});const p=Date.now()-t;n=0;w=0;
t=Date.now();await each('build',(i,r)=>{if(r.error)throw r.error;const q=performance.now();fs.writeFileSync('o/'+n++,r.value.buffer);w+=performance.now()-q;});
console.log('AFTER workers',size,d,'check',p,'save',Date.now()-t,'of which write',Math.round(w));pool.close();}}})();
