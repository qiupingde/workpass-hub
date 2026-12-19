param(
 [Parameter(Mandatory=$true)][string]$ParamsPath,
 [Parameter(Mandatory=$true)][string]$CasesPath,
 [Parameter(Mandatory=$true)][string]$AdbPath,
 [ValidateSet('reads','day-flow','resume-day','minute-flow','accrual','network','revoke','lose-submit','recover-submit')][string]$Phase,
 [ValidateSet('zh-CN','en-US')][string]$Locale='zh-CN',
 [ValidateSet(3108,3128,3138)][int]$HostPort=3108,
 [switch]$RevokeDuringRecovery,
 [string]$ServerCandidate='unspecified'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
if($RevokeDuringRecovery -and $Phase -ne 'recover-submit'){throw 'Membership recovery test is only valid for recover-submit'}
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
$cases=Get-Content -LiteralPath $CasesPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108' -or $settings.entitlements -ne 'true'){throw 'Explicit local entitlements QA only'}
if($cases.status -ne 'seeded-by-real-http' -or $cases.companyId -ne $settings.companyId){throw 'C3D fixture is not ready or company differs'}
foreach($key in @('hrEmail','employeeEmail','password','companyId','companyName')){if(-not $settings.$key){throw "Missing private argument: $key"}}
if((& $AdbPath -s emulator-5554 shell getprop ro.kernel.qemu).Trim() -ne '1'){throw 'Isolated emulator only'}
$directory=Join-Path $repo 'work/m2c3d/android'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$attempt=Get-Date -Format 'yyyyMMdd-HHmmss'
$caseSnapshot=Join-Path $directory "cases-$Phase-$Locale-$attempt.json"
Copy-Item -LiteralPath $CasesPath -Destination $caseSnapshot
$cases=Get-Content -LiteralPath $caseSnapshot -Raw | ConvertFrom-Json
if($cases.status -ne 'seeded-by-real-http' -or $cases.companyId -ne $settings.companyId){throw 'Captured case is not ready or company differs'}
$caseSha256=(Get-FileHash -LiteralPath $caseSnapshot -Algorithm SHA256).Hash.ToLowerInvariant()
$log=Join-Path $directory "ui-$Phase-$Locale-$attempt.txt"
$err=Join-Path $directory "ui-$Phase-$Locale-$attempt.stderr.txt"
$external='/sdcard/Android/data/com.workpasshub.android.debug/files'
& $AdbPath -s emulator-5554 shell am force-stop com.workpasshub.android.debug
& $AdbPath -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale
& $AdbPath -s emulator-5554 shell mkdir -p $external
& $AdbPath -s emulator-5554 push $caseSnapshot "$external/qa-c3d-cases.json" | Out-Null
if($LASTEXITCODE -ne 0){throw 'Case push failed'}
$deviceCaseHash=((& $AdbPath -s emulator-5554 shell sha256sum "$external/qa-c3d-cases.json"|Out-String).Trim() -split '\s+')[0]
if($deviceCaseHash -ne $caseSha256){throw 'Captured case differs from device file'}
& $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$HostPort"
$methods=@{reads='ownTypedAccountsLedgerPaginationAndFrozenCycles';'day-flow'='dayFundingApprovalWithdrawalAndWholeRevocationReview';'resume-day'='dayFundingApprovalWithdrawalAndWholeRevocationReview';'minute-flow'='minuteFundingPendingCancellationReleasesOriginalAllocation';accrual='explicitDueAccrualPreviewThenUserConfirmedPosting';network='realTcpReadFailureClearsLotAndRecoveryReReadsExactId';revoke='revokedMembershipHidesAllFundsAndRestoredAccessReadsAgain';'lose-submit'='fundedSubmitLostResponseKeepsImmutableOriginalRequest';'recover-submit'='processRestartRecoversCommittedLeaveReceiptWithoutNewSubmit'}
$arguments=@('am','instrument','-w','-r','-e','class',"com.workpasshub.android.LiveEntitlementQaTest#$($methods[$Phase])",'-e','phase',$Phase,'-e','attempt',$attempt)
if($RevokeDuringRecovery){$arguments+=@('-e','revokedRecovery','true')}
foreach($key in @('server','entitlements','hrEmail','employeeEmail','password','companyId','companyName')){if($settings.$key){$arguments+=@('-e',$key,[string]$settings.$key)}}
$arguments+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
$remote=($arguments|ForEach-Object{if($_.Contains("'") -or $_.Contains('"')){throw 'Quotes unsupported in local QA arguments'};"'$_'"}) -join ' '
$started=Get-Date
$process=$null
$proxy=$null
$proxyPort=$null
$networkProof=Join-Path $directory "network-transport-$Locale-$attempt.ndjson"
$dropProof=Join-Path $directory "drop-response-$Locale-$attempt.ndjson"
function Start-LocalProxy([int]$Port,[int]$Index){
 $script=Join-Path $PSScriptRoot 'c3d-read-network-proxy.cjs'
 $stdout=Join-Path $directory "proxy-$Locale-$attempt-$Index.stdout.txt"
 $stderr=Join-Path $directory "proxy-$Locale-$attempt-$Index.stderr.txt"
 $created=Start-Process -FilePath (Get-Command node).Source -ArgumentList @(('"'+$script+'"'),"$Port","$HostPort") -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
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
function Start-ResponseProxy([int]$Port){
 $script=Join-Path $PSScriptRoot 'c3d-drop-response-proxy.cjs'
 $stdout=Join-Path $directory "drop-proxy-$Locale-$attempt.stdout.txt"
 $stderr=Join-Path $directory "drop-proxy-$Locale-$attempt.stderr.txt"
 $argv=@(('"'+$script+'"'),"port=$Port","upstream=$HostPort",("company="+$settings.companyId),'action=submit',('"log='+$dropProof+'"'))
 $created=Start-Process -FilePath (Get-Command node).Source -ArgumentList $argv -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
 for($i=0;$i -lt 30;$i++){
   if((Test-Path $dropProof) -and ((Get-Content -LiteralPath $dropProof -Raw) -match '"event":"proxy_ready"')){return $created}
   $created.Refresh();if($created.HasExited){throw 'Response proxy failed; no existing process was stopped'}
   Start-Sleep -Milliseconds 100
 }
 if(-not $created.HasExited){Stop-Process -Id $created.Id}
 throw 'Response proxy startup timed out'
}
try{
 if($Phase -eq 'lose-submit'){
   $proxyPort=3113..3199|Where-Object{-not(Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue)}|Select-Object -First 1
   if(-not $proxyPort){throw 'No free isolated response proxy port'}
   $proxy=Start-ResponseProxy $proxyPort
   & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$proxyPort"
 }
 if($Phase -eq 'network'){
   # Stopping our transparent proxy closes established keep-alive sockets as well.
   # Removing only adb reverse does not reliably close existing connections.
   $proxyPort=3113..3199|Where-Object{-not(Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue)}|Select-Object -First 1
   if(-not $proxyPort){throw 'No free dedicated local QA proxy port'}
   $proxy=Start-LocalProxy $proxyPort 1
   & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$proxyPort"
   & $AdbPath -s emulator-5554 shell "echo waiting > $external/qa-c3d-network-stage.txt"
   $process=Start-Process -FilePath $AdbPath -ArgumentList @('-s','emulator-5554','shell',('"'+$remote+'"')) -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError $err
   $limit=(Get-Date).AddMinutes(4)
   $disconnected=$false
   $restored=$false
   while(-not $process.HasExited -and (Get-Date) -lt $limit){
     $stage=(& $AdbPath -s emulator-5554 shell cat "$external/qa-c3d-network-stage.txt" 2>$null | Out-String).Trim()
     if($stage -eq 'ready' -and -not $disconnected){
       Stop-Process -Id $proxy.Id
       $proxy.WaitForExit(5000)|Out-Null
       $proxy=$null
       [ordered]@{event='proxy_stopped_connections_closed';port=$proxyPort;at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
       & $AdbPath -s emulator-5554 shell "echo offline > $external/qa-c3d-network-stage.txt"
       $disconnected=$true
     }
     if($stage -eq 'failed' -and -not $restored){
       [ordered]@{event='app_observed_read_error_and_cleared_detail';at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
       $proxy=Start-LocalProxy $proxyPort 2
       & $AdbPath -s emulator-5554 shell "echo online > $external/qa-c3d-network-stage.txt"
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
   if($Phase -eq 'revoke' -or $RevokeDuringRecovery){& $AdbPath -s emulator-5554 shell "echo waiting > $external/qa-c3d-revoke-stage.txt"}
   # Never print the command: private local credentials are arguments, not evidence.
   $output=& $AdbPath -s emulator-5554 shell $remote
   $output | Set-Content -LiteralPath $log
 }
 $output | Write-Output
 $text=$output -join [Environment]::NewLine
 $passed=Test-AndroidInstrumentationResult -Text $text -Selector "com.workpasshub.android.LiveEntitlementQaTest#$($methods[$Phase])"
 if($Phase -eq 'lose-submit'){
   $drops=@(if(Test-Path $dropProof){Get-Content -LiteralPath $dropProof|ForEach-Object{$_|ConvertFrom-Json}|Where-Object{$_.event -eq 'response_truncated_after_upstream_commit'}})
   if($drops.Count -ne 1){$passed=$false}
 }
 if($Phase -eq 'recover-submit' -and $passed){
   $prior=Get-ChildItem -LiteralPath $directory -Filter "drop-response-$Locale-*.ndjson"|Sort-Object LastWriteTime -Descending|Select-Object -First 1
   if(-not $prior){throw 'No recorded upstream commit proof for this locale'}
   $drop=Get-Content -LiteralPath $prior.FullName|ForEach-Object{$_|ConvertFrom-Json}|Where-Object{$_.event -eq 'response_truncated_after_upstream_commit'}|Select-Object -Last 1
   $restored=(& $AdbPath -s emulator-5554 shell cat "$external/qa-c3d-recovery-proof.json"|Out-String)|ConvertFrom-Json
   $same=($restored.recovered -eq $true) -and ($drop.requestKeyHash -eq $restored.requestKeyHash) -and ($drop.forwardedBodyHash -eq $restored.forwardedBodyHash) -and ($drop.targetIdHash -eq $restored.targetIdHash)
   [ordered]@{matched=$same;requestKeyHash=$restored.requestKeyHash;bodyHash=$restored.forwardedBodyHash;targetIdHash=$restored.targetIdHash;locale=$Locale;at=(Get-Date).ToString('o')}|ConvertTo-Json|Set-Content (Join-Path $directory "receipt-proof-$Locale-$attempt.json")
   if(-not $same){$passed=$false}
 }
 $evidence=Join-Path $directory "ui-$Phase-$Locale-$attempt-evidence"
 New-Item -ItemType Directory -Path $evidence -Force | Out-Null
 $prefix="qa-c3d-$Phase-$($Locale.Split('-')[0])-$attempt-"
 $screenshots=@(& $AdbPath -s emulator-5554 shell ls "$external/" | ForEach-Object { $_.Trim() } | Where-Object { $_.StartsWith($prefix) -and $_ -match '^qa-c3d-[A-Za-z0-9_.-]+\.png$' })
 foreach($name in $screenshots){
   $target=Join-Path $evidence $name
   & $AdbPath -s emulator-5554 pull "$external/$name" $target 2>&1 | Out-String | Write-Output
   if($LASTEXITCODE -ne 0 -or -not(Test-Path -LiteralPath $target)){$passed=$false}
 }
 if($screenshots.Count -eq 0){$passed=$false}
 [ordered]@{attempt=$attempt;phase=$Phase;locale=$Locale;passed=$passed;screenshotCount=$screenshots.Count;startedAt=$started.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);device='Android 36 x86_64 emulator';serverCandidate=$ServerCandidate;hostPort=$HostPort;revokedRecovery=[bool]$RevokeDuringRecovery;caseFile=[IO.Path]::GetFileName($CasesPath);capturedCaseFile=[IO.Path]::GetFileName($caseSnapshot);caseSha256=$caseSha256;deviceCaseSha256=$deviceCaseHash;mainApkSha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '../app/build/outputs/apk/debug/app-debug.apk') -Algorithm SHA256).Hash.ToLowerInvariant();testApkSha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '../app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk') -Algorithm SHA256).Hash.ToLowerInvariant()}|ConvertTo-Json -Compress|Add-Content (Join-Path $directory 'ui-attempts.ndjson')
 if(-not $passed){throw "C3D UI phase failed: $log"}
}finally{
 & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$HostPort"
 if($process -and -not $process.HasExited){Stop-Process -Id $process.Id}
 if($proxy -and -not $proxy.HasExited){Stop-Process -Id $proxy.Id}
 if($Phase -eq 'network'){[ordered]@{event='qa_proxy_closed_and_direct_reverse_restored';at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof}
}
