const {spawnSync,execSync}=require('child_process');const fs=require('fs'),path=require('path'),os=require('os');
const root=path.resolve('..'),old=path.join(os.tmpdir(),'oldapp');
execSync(`git worktree add "${old}" origin/main`,{cwd:root,stdio:'inherit'});
const n=fs.readFileSync(root+'/main.js','utf8');let o=fs.readFileSync(old+'/main.js','utf8');
const cut=s=>[s.indexOf('function startEpubTest()'),s.indexOf('function testFinished(')];const [a,b]=cut(o),[c,d]=cut(n);
o=(o.slice(0,a)+n.slice(c,d)+o.slice(b)).replace("{stage, ...data}","{stage, ...data, at: now}");fs.writeFileSync(old+'/main.js',o);
fs.symlinkSync(root+'/node_modules',old+'/node_modules','junction');
const exe=require(root+'/node_modules/electron');
for(const lib of ['small','large']) for(const [label,cwd] of [['BEFORE',old],['AFTER',root]]){const t=fs.mkdtempSync(path.join(os.tmpdir(),'b-'));
spawnSync(exe,['.','--no-sandbox'],{cwd,env:{...process.env,DREAMY_TEST:'1',DREAMY_TEST_PORT:'1',DREAMY_TEST_OUT:t+'/out',DREAMY_TEST_USERDATA:t+'/ud',DREAMY_TEST_EPUB:JSON.stringify({paths:[path.resolve(lib)],mode:'copy',dest:t+'/dest',titles:{fileName:true,heading:true,toc:true,bookTitle:true},result:t+'/r.json'})}});
const j=JSON.parse(fs.readFileSync(t+'/r.json'));const took=s=>{const at=p=>j.progress.filter(m=>m.stage===s&&m.phase===p).map(m=>m.at);return JSON.stringify([at('start'),at('end')])+' '+(at('end').pop()-at('start').pop());};
console.log('APP',label,lib,'check',took('check'),'save',took('apply'),j.panelResult);}
