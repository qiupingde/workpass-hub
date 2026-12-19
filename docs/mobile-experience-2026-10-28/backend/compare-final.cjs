const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
function walk(root,relative=''){return fs.readdirSync(path.join(root,relative),{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(root,path.join(relative,e.name)):[path.join(relative,e.name)]).sort();}
const candidate='.output',runtime='work/employee-login/runtime-r4';
const files=walk(candidate),prior=walk(runtime);
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const rows=files.map(p=>{const a=fs.readFileSync(path.join(candidate,p)),old=path.join(runtime,p),b=fs.existsSync(old)?fs.readFileSync(old):null;return {path:p.replaceAll('\\','/'),candidateSha256:hash(a),runtimeSha256:b?hash(b):null,match:b!==null&&a.equals(b)};});
const removed=prior.filter(p=>!files.includes(p));
const result={candidate:'pnpm build after formatting employee-login.ts (r5)',runtime:'immutable runtime-r4 on 3298',candidateFiles:files.length,runtimeFiles:prior.length,matched:rows.every(r=>r.match)&&removed.length===0,changedFiles:rows.filter(r=>!r.match).map(r=>r.path),removed,rows};
fs.writeFileSync('work/employee-login/build-runtime-r5-comparison.json',JSON.stringify(result,null,2));
console.log(JSON.stringify({candidateFiles:result.candidateFiles,runtimeFiles:result.runtimeFiles,matched:result.matched,changedFiles:result.changedFiles,removed}));
