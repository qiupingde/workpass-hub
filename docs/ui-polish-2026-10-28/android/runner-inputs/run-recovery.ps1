param([string]$Serial='emulator-5558',[string]$Locale='en-US',[string]$CasesPath='work/ui-polish/android/recovery-cases-api26.json')
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$adb='C:/Users/Administrator/Documents/Codex/2026-10-26/new-chat/work/android-sdk/platform-tools/adb.exe'
$params=Get-Content work/ui-polish/android/params-recovery-private.json -Raw|ConvertFrom-Json
if(Get-NetTCPConnection -LocalPort 3230 -State Listen -ErrorAction SilentlyContinue){throw 'Reserved proxy port is occupied; do not stop its owner'}
& $adb -s $Serial push $CasesPath /sdcard/Android/data/com.workpasshub.android.debug/files/qa-m3b2-cases.json | Out-Null
$attempt=Get-Date -Format 'yyyyMMdd-HHmmss'
$proof=Join-Path $PSScriptRoot "drop-$Serial-$Locale-$attempt.ndjson"
$proxyScript=Join-Path $PSScriptRoot 'drop-response-proxy.cjs'
$proxy=Start-Process -FilePath (Get-Command node).Source -ArgumentList @(('"'+$proxyScript+'"'),'port=3230','upstream=3228',('company='+$params.companyId),'action=acknowledge',('"log='+$proof+'"')) -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $PSScriptRoot "drop-$attempt.stdout.txt") -RedirectStandardError (Join-Path $PSScriptRoot "drop-$attempt.stderr.txt")
try{
 for($i=0;$i -lt 30;$i++){if((Test-Path $proof) -and ((Get-Content $proof -Raw) -match 'proxy_ready')){break};Start-Sleep -Milliseconds 100}
 & ./work/ui-polish/android/run-live-v2.ps1 -ParamsPath work/ui-polish/android/params-recovery-private.json -Class 'LivePayrollAdjustmentsQaTest#realLostResponseRetainsOriginalEncryptedRequest' -Serial $Serial -Locale $Locale -Phase lose -TransportPort 3230
}finally{
 if($proxy -and -not $proxy.HasExited){Stop-Process -Id $proxy.Id}
 & $adb -s $Serial reverse tcp:3108 tcp:3228
}
& ./work/ui-polish/android/run-live-v2.ps1 -ParamsPath work/ui-polish/android/params-recovery-private.json -Class 'LivePayrollAdjustmentsQaTest#processRestartResolvesReceiptAndWithdrawnContentStaysHidden' -Serial $Serial -Locale $Locale -Phase recover
