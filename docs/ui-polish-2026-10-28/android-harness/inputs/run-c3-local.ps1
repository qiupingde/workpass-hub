param(
 [Parameter(Mandatory=$true)][string]$ParamsPath,
 [Parameter(Mandatory=$true)][string]$CasesPath,
 [Parameter(Mandatory=$true)][string]$AdbPath,
 [ValidateSet('usage','single-request','execute','cancel','lose-response','recover','network','unit-request','attendance-request','warning','legacy')][string]$Phase,
 [Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9-]+$')][string]$Scenario,
 [ValidateSet('zh-CN','en-US')][string]$Locale='zh-CN'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
$cases=Get-Content -LiteralPath $CasesPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108' -or $settings.workLimits -ne 'true'){throw 'Explicit local work-limit QA only'}
if(-not $cases.cases.$Scenario){throw "Missing isolated scenario: $Scenario"}
if($cases.status -ne 'seeded-by-real-http' -or $cases.companyId -ne $settings.companyId){throw 'C3 fixture is not ready or company differs'}
foreach($key in @('reviewerEmail','employeeEmail','password','companyId','companyName')){if(-not $settings.$key){throw "Missing private argument: $key"}}
if((& $AdbPath -s emulator-5554 shell getprop ro.kernel.qemu).Trim() -ne '1'){throw 'Isolated emulator only'}
$directory=Join-Path $repo 'work/m2c3/android'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$attempt=Get-Date -Format 'HHmmss'
$log=Join-Path $directory "ui-$Scenario-$Phase-$Locale-$attempt.txt"
$err=Join-Path $directory "ui-$Scenario-$Phase-$Locale-$attempt.stderr.txt"
$external='/sdcard/Android/data/com.workpasshub.android.debug/files'
& $AdbPath -s emulator-5554 shell am force-stop com.workpasshub.android.debug
& $AdbPath -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale
& $AdbPath -s emulator-5554 shell mkdir -p $external
& $AdbPath -s emulator-5554 push $CasesPath "$external/qa-c3-cases.json" | Out-Null
& $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
$methods=@{legacy='oldApkCannotBypassServerLimitAndKeepsDraft';'unit-request'='batchBlockedUnitReevaluatesLatestVersionAndRequestsWholeUnit';'attendance-request'='attendanceSavedCalculationKeepsEvidenceWhenDraftGenerationIsBlocked';warning='successfulWarningIsAConfirmedOperationAndNeverAutoRetried';usage='employeeUsageAndNoExceptionAuthority';'single-request'='originalSingleBlockedThenExplicitExceptionRequest';execute='approvedExactOperationExecutesAndReadsResult';cancel='pendingExceptionCanBeCancelledWithoutExecutingOriginal';'lose-response'='authorizedCommandLosesResponseWithoutClaimingSuccess';recover='processRestartRecoversSameAuthorizedRequestAndExactResult';network='realReadTransportFailureClearsCurrentAggregateAndRestoresExactUsage'}
$testClass=if($Phase -eq 'legacy'){'LiveLegacyWorkLimitQaTest'}else{'LiveWorkLimitQaTest'}
$arguments=@('am','instrument','-w','-r','-e','class',"com.workpasshub.android.$testClass#$($methods[$Phase])",'-e','phase',$Phase,'-e','scenario',$Scenario)
foreach($key in @('server','workLimits','reviewerEmail','employeeEmail','hrEmail','password','companyId','companyName')){if($settings.$key){$arguments+=@('-e',$key,[string]$settings.$key)}}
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
 if($Phase -eq 'lose-response'){
   $proxyPort=3113..3199|Where-Object{-not(Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue)}|Select-Object -First 1
   if(-not $proxyPort){throw 'No free dedicated local QA proxy port'}
   $script=Join-Path $PSScriptRoot 'c3-drop-response-proxy.cjs'
   $proxyLog=Join-Path $directory "drop-$Scenario-$Locale-$attempt.ndjson"
   $action="time.$($cases.cases.$Scenario.action)"
   if($action -notin @('time.save','time.submit','time.approve')){throw 'Unsupported authorized original operation in this phase'}
   $argv=@($script,"port=$proxyPort","company=$($settings.companyId)","action=$action","log=$proxyLog")|ForEach-Object{'"'+$_+'"'}
   $proxy=Start-Process -FilePath (Get-Command node).Source -ArgumentList $argv -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $directory "drop-$attempt.stdout.txt") -RedirectStandardError (Join-Path $directory "drop-$attempt.stderr.txt")
   $ready=$false
   for($i=0;$i -lt 40;$i++){if((Test-Path $proxyLog) -and ((Get-Content -LiteralPath $proxyLog -Raw) -match 'proxy_ready')){$ready=$true;break};$proxy.Refresh();if($proxy.HasExited){throw 'Own response proxy exited before ready'};Start-Sleep -Milliseconds 100}
   if(-not $ready){throw 'Own response proxy did not start'}
   & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$proxyPort"
 }
 if($Phase -eq 'network'){
   # Stopping our transparent proxy closes established keep-alive sockets as well.
   # Removing only adb reverse does not reliably close existing connections.
   $proxyPort=3113..3199|Where-Object{-not(Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue)}|Select-Object -First 1
   if(-not $proxyPort){throw 'No free dedicated local QA proxy port'}
   $proxy=Start-LocalProxy $proxyPort 1
   & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$proxyPort"
   & $AdbPath -s emulator-5554 shell "echo waiting > $external/qa-c3-network-stage.txt"
   $process=Start-Process -FilePath $AdbPath -ArgumentList @('-s','emulator-5554','shell',('"'+$remote+'"')) -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError $err
   $limit=(Get-Date).AddMinutes(4)
   $disconnected=$false
   $restored=$false
   while(-not $process.HasExited -and (Get-Date) -lt $limit){
     $stage=(& $AdbPath -s emulator-5554 shell cat "$external/qa-c3-network-stage.txt" 2>$null | Out-String).Trim()
     if($stage -eq 'ready' -and -not $disconnected){
       Stop-Process -Id $proxy.Id
       $proxy.WaitForExit(5000)|Out-Null
       $proxy=$null
       [ordered]@{event='proxy_stopped_connections_closed';port=$proxyPort;at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
       & $AdbPath -s emulator-5554 shell "echo offline > $external/qa-c3-network-stage.txt"
       $disconnected=$true
     }
     if($stage -eq 'failed' -and -not $restored){
       [ordered]@{event='app_observed_read_error_and_cleared_detail';at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
       $proxy=Start-LocalProxy $proxyPort 2
       & $AdbPath -s emulator-5554 shell "echo online > $external/qa-c3-network-stage.txt"
       $restored=$true
     }
     Start-Sleep -Milliseconds 250
     $process.Refresh()
   }
   if(-not $process.HasExited){Stop-Process -Id $process.Id;throw 'Bounded local network test timed out'}
   $output=Get-Content -LiteralPath $log
 }else{
   # Never print the command: private local credentials are arguments, not evidence.
   $output=& $AdbPath -s emulator-5554 shell $remote
   $output | Set-Content -LiteralPath $log
 }
 $output | Write-Output
 $text=$output -join [Environment]::NewLine
 $passed=Test-AndroidInstrumentationResult -Text $text -Selector "com.workpasshub.android.$testClass#$($methods[$Phase])"
 [ordered]@{scenario=$Scenario;phase=$Phase;locale=$Locale;passed=$passed;startedAt=$started.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);device='Android 36 x86_64 emulator'}|ConvertTo-Json -Compress|Add-Content (Join-Path $directory 'ui-attempts.ndjson')
 $evidence=Join-Path $directory "ui-$Scenario-$Phase-$Locale-$attempt-evidence"
 New-Item -ItemType Directory -Path $evidence -Force | Out-Null
 $language=$Locale.Split('-')[0]
 $remoteFiles=& $AdbPath -s emulator-5554 shell "ls $external/qa-c3-$Scenario-$language-*" 2>$null
 foreach($remoteFile in $remoteFiles){$remoteFile=$remoteFile.Trim();if($remoteFile.StartsWith("$external/qa-c3-$Scenario-$language-")){& $AdbPath -s emulator-5554 pull $remoteFile $evidence 2>&1 | Out-String | Write-Output}}
 if(-not $passed){throw "C3 UI phase failed: $log"}
}finally{
 & $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
 if($process -and -not $process.HasExited){Stop-Process -Id $process.Id}
 if($proxy -and -not $proxy.HasExited){Stop-Process -Id $proxy.Id}
 if($Phase -eq 'network'){[ordered]@{event='qa_proxy_closed_and_direct_reverse_restored';at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof}
}
