import json,urllib.request,urllib.parse,urllib.error,http.cookiejar
from pathlib import Path
p=Path('work/business-journey-20261029/payslip-switch-live/private-args.json'); f=json.loads(p.read_text(encoding='utf-8'))
base='http://127.0.0.1:3487'; headers={'Host':'127.0.0.1:3108','Origin':'http://127.0.0.1:3108','Content-Type':'application/json'}
opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
def call(path,data=None,admin=False):
 h=dict(headers)
 if admin: h['Cookie']=f['adminCookie']
 req=urllib.request.Request(base+path,headers=h,data=json.dumps(data).encode() if data is not None else None)
 try:
  with opener.open(req,timeout=80) as r: return r.status,json.load(r)
 except urllib.error.HTTPError as e: return e.code,json.load(e)
def change(enabled,version):
 body={'companyId':f['companyId'],'action':'payslipAccess','data':{'personId':f['personId'],'membershipId':f['membershipId'],'version':version,'enabled':enabled}}
 status,obj=call('/api/hr/employee-access',body,True)
 if status!=200: raise RuntimeError('Admin mutation status '+str(status))
 return obj['data']['version']
def bootstrap():
 status,obj=call('/api/hr/mobile?'+urllib.parse.urlencode({'companyId':f['companyId']}))
 if status!=200: raise RuntimeError('Bootstrap status '+str(status))
 return obj['data']
status,obj=call('/api/hr/mobile/sign-in',{'companyId':f['companyId'],'employeeNumber':f['employeeNumber'],'password':f['password']})
if status!=200 or obj['data']['requiresPasswordChange']: raise RuntimeError('Synthetic login failed '+str(status))
assert bootstrap()['capabilities']['canReadOwnPayroll'] is True
v=change(False,f['version'])
try:
 boot=bootstrap(); assert not boot['capabilities']['canReadOwnPayroll'] and 'self.clock' in boot['permissions']
 q=urllib.parse.urlencode({'companyId':f['companyId'],'view':'payrolls','scope':'mine','settlementRepresentation':'published_financial_v4'})
 status,_=call('/api/hr/payroll-windows?'+q); assert status==403,('payroll',status)
 q=urllib.parse.urlencode({'companyId':f['companyId'],'view':'configuration'})
 status,attendance=call('/api/hr/attendance?'+q); assert status==200 and attendance['data']['canRecordOwn'] is True,(status,'attendance')
 print('Synthetic real HTTP: sign-in 200, disabled payroll 403, attendance enabled.')
finally:
 f['version']=change(True,v); p.write_text(json.dumps(f,indent=2),encoding='utf-8')
assert bootstrap()['capabilities']['canReadOwnPayroll'] is True
print('Synthetic real HTTP: access restored; test state reset.')
