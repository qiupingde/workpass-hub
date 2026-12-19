import {readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const s=JSON.parse(readFileSync('work/ui-polish/android/fixture-private.json','utf8')),base='http://127.0.0.1:3228';
async function api(body){const r=await fetch(base+'/api/hr/mobile/leave'+(body?'':'?'+new URLSearchParams({companyId:s.companyId,scope:'mine',page:'1',pageSize:'50'})),{method:body?'POST':'GET',headers:{Cookie:s.accounts.employee.cookie,Origin:base,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const j=await r.json();assert.ok(r.ok&&j.code===0, `${r.status} ${j.message}`);return j.data;}
const rows=(await api()).items.filter(x=>x.status==='pending'&&(x.reason.startsWith('Isolated Android half-day withdrawal ')||x.reason.startsWith('Isolated Android hourly approval '))&&['2026-11-02','2026-11-03'].includes(x.startOn));const proof=[];
for(const row of rows){assert.ok(row.canCancel);await api({companyId:s.companyId,action:'cancel',data:{id:row.id,version:row.version}});proof.push({id:row.id,date:row.startOn,previousStatus:row.status,reason:'Synthetic test pending after shared balance concurrency or old LazyColumn locator failure; cancelled through authorized API before sequential native rerun.'});}
writeFileSync('work/ui-polish/android/native10-leave-cleanup.json',JSON.stringify(proof,null,2));console.log(JSON.stringify({cancelled:proof.length}));


