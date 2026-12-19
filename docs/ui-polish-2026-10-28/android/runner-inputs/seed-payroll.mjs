import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const base='http://127.0.0.1:3228',file='work/ui-polish/android/fixture-private.json',s=JSON.parse(readFileSync(file,'utf8'));
const save=()=>writeFileSync(file,JSON.stringify(s,null,2));
async function api(route,action,data,role='admin'){
 const body=action?{companyId:s.companyId,action,data}:undefined;
 const r=await fetch(base+'/api/hr/'+route,{method:body?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json',Cookie:s.accounts[role].cookie},body:body?JSON.stringify(body):undefined});
 const j=await r.json();assert.ok(r.ok&&j.code===0,`${route.split('?')[0]} ${r.status} ${j.message}`);return j.data;
}
const read=(endpoint,params,role='admin')=>api(endpoint+'?'+new URLSearchParams({companyId:s.companyId,...params}),undefined,undefined,role);
async function step(key,endpoint,action,data,role='admin'){
 const row=s.steps[key]??={idempotencyKey:randomUUID()};save();if(row.result)return row.result;
 row.result=await api(endpoint,action,{...data,idempotencyKey:row.idempotencyKey},role);save();return row.result;
}
const definition={name:'Android explicit monthly QA salary',effectiveFrom:'2026-01-01',effectiveUntil:null,applicabilityNote:'Synthetic acceptance only',currency:'SGD',timeBasis:'canonical',actualDateAllocation:'earliest_first',base:{kind:'monthly_salary',amountCents:100000,proration:'calendar_days',eligibleDays:'confirmed_employment',rounding:'half_up'},premiumRates:[],deductions:{kind:'explicit_coverage',unpaidLeave:{enabled:false,rate:null},absence:{enabled:false,rate:null},normalAdjustment:{kind:'ignore_for_monthly_salary'},unit:'minute',overlapPriority:'unpaid_leave_first'},allowances:{basis:'confirmed_statements',rounding:'half_up'}};
const policy=await step('payroll-policy','payroll-settlement','policy.save',{personId:s.personId,definition});
await step('payroll-policy-publish','payroll-settlement','policy.publish',{id:policy.id,version:policy.version,expectedLatestPublishedId:null,confirmedApplicable:true});
const detail=id=>read('payroll-windows',{view:'payroll',scope:'management',id,settlementRepresentation:'adjustments_v3'});
const cases={status:'seeded-by-real-http',serverCandidate:'candidate3',hostPort:3228,companyId:s.companyId,personId:s.personId,recovery:{}};
for(const [language,month,last] of [['zh','2026-04','30'],['en','2026-05','31'],['api26','2026-06','30']]){
 let original=s.steps['original-'+language]?.result;
 if(!original){const intent={personId:s.personId,timeSelection:'all_approved_in_period',quantityStatementIds:[],absenceDays:[],manualLines:[],employeeNote:'Synthetic original for native unknown-response recovery',managementNote:'Synthetic private calculation',window:{kind:'regular',startOn:month+'-01',endOn:month+'-'+last,postingMonth:month,scheduledPayOn:month+'-'+last,fixedAllowancePosting:'month_end'}};
 const p=await api('payroll-windows','preview',{intent});assert.equal(p.status,'ready');original=await step('original-'+language,'payroll-windows','draft.create',{intent,expectedSourceFingerprint:p.sourceFingerprint,expectedIntentFingerprint:p.intentFingerprint});}
 if(!s.steps['original-approve-'+language]){const d=await detail(original.id);await step('original-approve-'+language,'payroll-windows','approve',{id:d.id,version:d.version,calculationId:d.calculationId,expectedSourceFingerprint:d.sourceFingerprint,reason:'Independent synthetic approval'},'finance');}
 if(!s.steps['original-publish-'+language]){const d=await detail(original.id);await step('original-publish-'+language,'payroll-windows','publication.publish',{id:d.id,version:d.version,calculationId:d.calculationId,expectedLatestPublicationId:d.publication?.id??null,confirmedRelease:true});}
 let adjustment=s.steps['adjustment-'+language]?.result;
 if(!adjustment){const lines=await read('payroll-adjustments',{view:'originalLines',id:original.id,page:1,pageSize:50});const line=lines.items.find(x=>x.category==='monthly_salary');assert.ok(line);
 const dates=[...line.actualDates].sort();const intent={kind:'revaluation',originalPayrollId:original.id,postingMonth:'2026-12',scheduledPayOn:'2026-12-28',rateChanges:[{originalLineId:line.originalLineId,effectiveFrom:dates[0],effectiveUntil:dates.at(-1),rate:{...line.rate,minorUnits:110000},employeeExplanation:'Synthetic effective-date correction'}],employeeNote:'Reading only. No agreement to repayment.',managementReason:'Synthetic independent review'};
 const p=await api('payroll-adjustments','preview',{intent});assert.equal(p.status,'ready');adjustment=await step('adjustment-'+language,'payroll-adjustments','draft.create',{intent,expectedSourceFingerprint:p.sourceFingerprint,expectedIntentFingerprint:p.intentFingerprint});}
 const adjustmentRead=()=>read('payroll-adjustments',{view:'case',scope:'management',id:adjustment.id});
 if(!s.steps['adjustment-approve-'+language]){const d=await adjustmentRead();await step('adjustment-approve-'+language,'payroll-adjustments','approve',{id:d.id,version:d.version,calculationId:d.calculationId,expectedSourceFingerprint:d.sourceFingerprint,reason:'Independent native recovery QA approval'},'finance');}
 if(!s.steps['adjustment-publish-'+language]){const d=await adjustmentRead();await step('adjustment-publish-'+language,'payroll-adjustments','publication.publish',{id:d.id,version:d.version,calculationId:d.calculationId});}
 const d=await read('payroll-adjustments',{view:'case',scope:'mine',id:adjustment.id},'employee');assert.equal(d.publication.acknowledgement,null);
 cases.recovery[language]={caseId:d.id,postingMonth:d.postingMonth,direction:d.effect.direction,amountCents:d.effect.amountCents,settlementAvailability:d.currentSettlement.availability,publicationId:d.publication.id,contentVersion:d.publication.contentVersion,originalPayrollId:original.id,originalNetCents:100000,expectedVisibleAfterRecovery:true};
}
writeFileSync('work/ui-polish/android/recovery-cases.json',JSON.stringify(cases,null,2));
const params=JSON.parse(readFileSync('work/ui-polish/android/params-employee-private.json','utf8'));params.payrollAdjustments='true';params.expectedVersion='0.14.1';writeFileSync('work/ui-polish/android/params-recovery-private.json',JSON.stringify(params,null,2));
console.log(JSON.stringify({status:'seeded-by-real-http',caseCount:3,companyId:s.companyId,nativeUiExecuted:false}));
