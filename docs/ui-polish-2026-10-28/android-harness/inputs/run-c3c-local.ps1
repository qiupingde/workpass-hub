param(
 [Parameter(Mandatory=$true)][string]$ParamsPath,
 [Parameter(Mandatory=$true)][string]$CasesPath,
 [Parameter(Mandatory=$true)][string]$AdbPath,
 [ValidateSet('employee','foreman','network','restricted','revoke')][string]$Phase,
 [ValidateSet('zh-CN','en-US')][string]$Locale='zh-CN',
 [string]$ServerCandidate='unspecified'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
$cases=Get-Content -LiteralPath $CasesPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108' -or $settings.planning -ne 'true'){throw 'Explicit local planning QA only'}
if($cases.status -ne 'seeded-by-real-http' -or $cases.companyId -ne $settings.companyId){throw 'C3C fixture is not ready or company differs'}
foreach($key in @('reviewerEmail','employeeEmail','password','companyId','companyName')){if(-not $settings.$key){throw "Missing private argument: $key"}}
if((& $AdbPath -s emulator-5554 shell getprop ro.kernel.qemu).Trim() -ne '1'){throw 'Isolated emulator only'}
$directory=Join-Path $repo 'work/m2c3c/android'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$attempt=Get-Date -Format 'HHmmss'
$log=Join-Path $directory "ui-$Phase-$Locale-$attempt.txt"
$err=Join-Path $directory "ui-$Phase-$Locale-$attempt.stderr.txt"
$external='/sdcard/Android/data/com.workpasshub.android.debug/files'
& $AdbPath -s emulator-5554 shell am force-stop com.workpasshub.android.debug
& $AdbPath -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale
& $AdbPath -s emulator-5554 shell mkdir -p $external
& $AdbPath -s emulator-5554 push $CasesPath "$external/qa-c3c-cases.json" | Out-Null
& $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
$methods=@{employee='employeePlansActualReferencePublishedHistoryAndExactSource';foreman='completeForemanReadsOnlyPersonalProjection';network='actualTcpFailureClearsSnapshotAndExactReadRecovers';restricted='incompleteScopeRejectsCompleteForecastAndExactPublishedRun';revoke='revokedMembershipClearsPublishedPlanAndRestoredAccessReReads'}
$arguments=@('am','instrument','-w','-r','-e','class',"com.workpasshub.android.LivePlanningQaTest#$($methods[$Phase])",'-e','phase',$Phase)
foreach($key in @('server','planning','reviewerEmail','employeeEmail','restrictedEmail','password','companyId','companyName')){if($settings.$key){$arguments+=@('-e',$key,[string]$settings.$key)}}
$arguments+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
$remote=($arguments|ForEach-Object{if($_.Contains("'") -or $_.Contains('"')){throw 'Quotes unsupported in local QA arguments'};"'$_'"}) -join ' '
$started=Get-Date
$process=$null
$proxy=$null
$proxyPort=$null
$networkProof=Join-Path $directory "network-transport-$Locale-$attempt.ndjson"
function Start-LocalProxy([int]$Port,[int]$Index){
 $script=Join-Path $PSScriptRoot 'read-network-proxy.cjs'
 $stdout=Join-Path $directory "proxy-$Locale-$attempt-$Index.stdout.txt"
 $stderr=Join-Path $directory "proxy-$Locale-$attempt-$Index.stderr.txt"
 $created=Start-Process -FilePath (Get-Command node).Source -ArgumentList @(('"'+$script+'"'),"$Port") -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
 for($i=0;$i -lt 30;$i++){
   if((Test-Path $stdout) -and ((Get-Content -LiteralPath $stdout -Raw) -match 'proxy_ready')){
     [ordered]@{event='proxy_started';index=$Index;port=$Port;at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
     return $created
   }
   $created.Refresh();if($created.HasExited){throw 'The local proxy did not start; no existing process was stopped'}
   Start-Sleep -Milliseconds 100
 }
 if(-not $created.HasExited){Stop-Process -Id $created.Id}
 throw 'Local proxy startup timed out'
}
try{
 if($Phase -eq 'network'){
   # Stopping our transparent proxy closes established keep-alive sockets as well.
   # Removing only adb reverse does not reliably close existing connections.
   $proxyPort=3113..3199|Where-Object{-not(Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue)}|Select-Object -First 1
   if(-not $proxyPort){throw 'No free dedicated local QA proxy port'}
   $proxy=Start-LocalProxy $proxyPort 1
   & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$proxyPort"
   & $AdbPath -s emulator-5554 shell "echo waiting > $external/qa-c3c-network-stage.txt"
   $process=Start-Process -FilePath $AdbPath -ArgumentList @('-s','emulator-5554','shell',('"'+$remote+'"')) -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError $err
   $limit=(Get-Date).AddMinutes(4)
   $disconnected=$false
   $restored=$false
   while(-not $process.HasExited -and (Get-Date) -lt $limit){
     $stage=(& $AdbPath -s emulator-5554 shell cat "$external/qa-c3c-network-stage.txt" 2>$null | Out-String).Trim()
     if($stage -eq 'ready' -and -not $disconnected){
       Stop-Process -Id $proxy.Id
       $proxy.WaitForExit(5000)|Out-Null
       $proxy=$null
       [ordered]@{event='proxy_stopped_connections_closed';port=$proxyPort;at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
       & $AdbPath -s emulator-5554 shell "echo offline > $external/qa-c3c-network-stage.txt"
       $disconnected=$true
     }
     if($stage -eq 'failed' -and -not $restored){
       [ordered]@{event='app_observed_read_error_and_cleared_detail';at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
       $proxy=Start-LocalProxy $proxyPort 2
       & $AdbPath -s emulator-5554 shell "echo online > $external/qa-c3c-network-stage.txt"
       $restored=$true
     }
     Start-Sleep -Milliseconds 250
     $process.Refresh()
   }
   if(-not $process.HasExited){Stop-Process -Id $process.Id;throw 'Bounded local network test timed out'}
   $output=Get-Content -LiteralPath $log
 }else{
   # An external administrator coordinates only the isolated fixture membership.
   # Credentials for that administrator are never supplied to the app/test APK.
   if($Phase -eq 'revoke'){& $AdbPath -s emulator-5554 shell "echo waiting > $external/qa-c3c-revoke-stage.txt"}
   # Never print the command: private local credentials are arguments, not evidence.
   $output=& $AdbPath -s emulator-5554 shell $remote
   $output | Set-Content -LiteralPath $log
 }
 $output | Write-Output
 $text=$output -join [Environment]::NewLine
 $passed=Test-AndroidInstrumentationResult -Text $text -Selector "com.workpasshub.android.LivePlanningQaTest#$($methods[$Phase])"
 [ordered]@{phase=$Phase;locale=$Locale;passed=$passed;startedAt=$started.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);device='Android 36 x86_64 emulator';serverCandidate=$ServerCandidate;caseFile=[IO.Path]::GetFileName($CasesPath);caseSha256=(Get-FileHash -LiteralPath $CasesPath -Algorithm SHA256).Hash.ToLowerInvariant();mainApkSha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '../app/build/outputs/apk/debug/app-debug.apk') -Algorithm SHA256).Hash.ToLowerInvariant();testApkSha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '../app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk') -Algorithm SHA256).Hash.ToLowerInvariant()}|ConvertTo-Json -Compress|Add-Content (Join-Path $directory 'ui-attempts.ndjson')
 $evidence=Join-Path $directory "ui-$Phase-$Locale-$attempt-evidence"
 & $AdbPath -s emulator-5554 pull "$external/" $evidence 2>&1 | Out-String | Write-Output
 if(-not $passed){throw "C3C UI phase failed: $log"}
}finally{
 & $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
 if($process -and -not $process.HasExited){Stop-Process -Id $process.Id}
 if($proxy -and -not $proxy.HasExited){Stop-Process -Id $proxy.Id}
 if($Phase -eq 'network'){[ordered]@{event='qa_proxy_closed_and_direct_reverse_restored';at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof}
}
