import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
const base='http://127.0.0.1:3228',file='work/ui-polish/android/fixture-private.json';
const old=JSON.parse(readFileSync('work/qa-2026-10-26/android-private-state.json','utf8'));
const s=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{runId:Date.now().toString(36),accounts:old.accounts,password:old.password,steps:{}};
const save=()=>writeFileSync(file,JSON.stringify(s,null,2));save();
async function request(path,body,role='admin'){
 const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json',Cookie:s.accounts[role].cookie},body:body?JSON.stringify(body):undefined});
 const json=await r.json();assert.ok(r.ok&&json.code===0,`${path} ${r.status} ${json.message}`);return json.data;
}
async function step(name,route,action,data){
 const row=s.steps[name]??={idempotencyKey:randomUUID()};save();if(row.result)return row.result;
 row.result=await request('/api/hr/'+route,{companyId:s.companyId,action,data:{...data,idempotencyKey:row.idempotencyKey}});save();return row.result;
}
s.companyName??=`Android UI acceptance ${s.runId}`;
s.companyId??=(await step('company','command','company.create',{name:s.companyName})).id;save();
s.personName??='Android acceptance employee';
s.personId??=(await step('person','command','person.save',{fullName:s.personName,status:'active'})).id;save();
for(const role of ['employee','foreman','hr','finance','caseworker'])await step('member-'+role,'command','member.save',{email:s.accounts[role].email,role,active:true,personId:role==='employee'?s.personId:null});
s.siteName??='Android acceptance workplace';
s.siteId??=(await step('site','command','site.save',{name:s.siteName})).id;save();
await step('assignment','command','assignment.save',{personId:s.personId,siteId:s.siteId,foremanUserId:s.accounts.foreman.userId,startOn:'2026-01-01',endOn:'2026-12-31'});
await step('employment','command','employment.save',{personId:s.personId,employerName:s.companyName,jobTitle:'Synthetic acceptance',startOn:'2026-01-01',endOn:null,status:'active'});
await step('calendar','leave-management','calendar.save',{version:0,definition:{timezone:'Asia/Singapore',holidays:[],workingDates:[]}});
s.managedPolicyName='Android learning leave';
s.policyId??=(await step('policy','leave-management','policy.save',{definition:{code:'ANDROID_TEST',name:s.managedPolicyName,leaveType:'annual',dailyMinutes:480,dayStartTime:'09:00',workWeek:[1,2,3,4,5],entitlementMode:'manual',annualGrantMinutes:0,monthlyAccrualMinutes:0,allowNegative:false,allowedUnits:['day','half_day','hours']}})).id;save();
await step('policy-publish','leave-management','policy.publish',{id:s.policyId,version:1});
s.workflowId??=(await step('workflow','leave-management','workflow.save',{definition:{name:'Android two-stage explicit reviewers',routes:[{name:'Default',leaveTypes:[],steps:[{name:'Finance first stage',mode:'all',approvers:{kind:'users',userIds:[s.accounts.finance.userId]}},{name:'HR final stage',mode:'all',approvers:{kind:'users',userIds:[s.accounts.hr.userId]}}]}]}})).id;save();
await step('workflow-publish','leave-management','workflow.publish',{id:s.workflowId,version:1});
await step('quota','leave-management','entitlement.adjust',{personId:s.personId,policyId:s.policyId,year:2026,version:0,mode:'adjust',minutes:48000,reason:'Synthetic local acceptance only'});
const rounding={minimumMinutes:15,roundingMinutes:15,rounding:'floor'};
s.shiftId??=(await step('shift','scheduling','shift.save',{definition:{code:'ACCEPT',name:'Acceptance shift',enabled:true,validFrom:'2026-01-01',validUntil:'2026-12-31',days:Array.from({length:7},(_,i)=>({weekday:i+1,dayType:i===6?'rest':'work',startMinute:540,endMinute:1080,breaks:[{startMinute:720,endMinute:780}]})),earlyOvertime:rounding,lateOvertime:rounding,restDay:rounding,publicHoliday:rounding,lateGraceMinutes:5,earlyLeaveGraceMinutes:5,graceMode:'anomaly_only',maxWorkMinutes:600}})).id;save();
await step('shift-publish','scheduling','shift.publish',{id:s.shiftId,version:1});
await step('schedule','scheduling','assignment.save',{personId:s.personId,shiftId:s.shiftId,startOn:'2026-01-01',endOn:'2026-12-31'});
s.ready=true;save();
for(const role of ['employee','foreman','hr','finance','caseworker','admin']){
 const params={visualAcceptance:'true',role,server:'http://127.0.0.1:3108',companyId:s.companyId,companyName:s.companyName,password:s.password,allowWrites:'true',managedLeave:'true',managedPolicyName:s.managedPolicyName,managedLeaveDate:'2026-11-02',firstReviewerEmail:s.accounts.finance.email,personName:s.personName,siteName:s.siteName,attendance:'true'};
 for(const [r,a] of Object.entries(s.accounts))params[r+'Email']=a.email;
 writeFileSync(`work/ui-polish/android/params-${role}-private.json`,JSON.stringify(params,null,2));
}
writeFileSync('work/ui-polish/android/fixture-public.json',JSON.stringify({serverCandidate:'C3-3228',companyId:s.companyId,companyName:s.companyName,personId:s.personId,siteId:s.siteId,policyId:s.policyId,workflowId:s.workflowId,roles:Object.keys(s.accounts),status:'seeded-by-real-http'},null,2));
console.log(JSON.stringify({status:'seeded-by-real-http',companyId:s.companyId,roles:Object.keys(s.accounts)}));
