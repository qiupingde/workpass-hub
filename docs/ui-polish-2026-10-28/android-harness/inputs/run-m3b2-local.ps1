param(
 [Parameter(Mandatory=$true)][string]$ParamsPath,
 [Parameter(Mandatory=$true)][string]$CasesPath,
 [Parameter(Mandatory=$true)][string]$AdbPath,
 [ValidateSet('reads','paging','density','ack','network','revoke','lose','recover','legacy_recover','legacy_receipt','management')][string]$Phase,
 [ValidateSet('zh-CN','en-US')][string]$Locale='zh-CN',
 [ValidateSet(3208,3218,3228)][int]$HostPort=3208,
 [string]$ServerCandidate='unspecified'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
$cases=Get-Content -LiteralPath $CasesPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108' -or $settings.payrollAdjustments -ne 'true'){throw 'Explicit local payrollAdjustments QA only'}
if($cases.status -ne 'seeded-by-real-http' -or $cases.companyId -ne $settings.companyId){throw 'M3B2a fixture is not ready or company differs'}
foreach($key in @('employeeEmail','password','companyId','companyName')){if(-not $settings.$key){throw "Missing private argument: $key"}}
if($Phase -eq 'management' -and -not $settings.financeEmail){throw 'Missing private finance QA argument'}
if((& $AdbPath -s emulator-5554 shell getprop ro.kernel.qemu).Trim() -ne '1'){throw 'Isolated emulator only'}
$directory=Join-Path $repo 'work/m3b2/android'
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
& $AdbPath -s emulator-5554 push $caseSnapshot "$external/qa-m3b2-cases.json" | Out-Null
if($LASTEXITCODE -ne 0){throw 'Case push failed'}
$deviceCaseHash=((& $AdbPath -s emulator-5554 shell sha256sum "$external/qa-m3b2-cases.json"|Out-String).Trim() -split '\s+')[0]
if($deviceCaseHash -ne $caseSha256){throw 'Captured case differs from device file'}
& $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$HostPort"
$methods=@{reads='positiveNegativeZeroAndUnavailableSettlementKeepFrozenFactsSeparate';paging='realServerPaginationAndOriginalPayrollPermissionAreIndependent';density='narrowLargeFontDetailsKeepExactAmountsAndExpandableEvidence';ack='deliberateAcknowledgementBindsExactPublishedContentWithoutConsent';network='actualConnectionLossClearsAmountsThenExactReadRecovers';revoke='revokedMembershipHidesFinancialStateAndRestoredMemberRereads';lose='realLostResponseRetainsOriginalEncryptedRequest';recover='processRestartResolvesReceiptAndWithdrawnContentStaysHidden';legacy_recover='old013UnknownPayrollAcknowledgementRecoversUnchangedAfterUpgrade';legacy_receipt='originalReceiptIsStableAfterServiceUpgrade';management='authorizedFinanceReadsValuationAndActualReturnsWithoutMobileWrites'}
$arguments=@('am','instrument','-w','-r','-e','class',"com.workpasshub.android.LivePayrollAdjustmentsQaTest#$($methods[$Phase])",'-e','phase',$Phase,'-e','attempt',$attempt)
foreach($key in @('server','payrollAdjustments','expectedVersion','employeeEmail','financeEmail','password','companyId','companyName')){if($settings.$key){$arguments+=@('-e',$key,[string]$settings.$key)}}
$arguments+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
$remote=($arguments|ForEach-Object{if($_.Contains("'") -or $_.Contains('"')){throw 'Quotes unsupported in local QA arguments'};"'$_'"}) -join ' '
function Installed-ApkHash([string]$Package){
 $line=(& $AdbPath -s emulator-5554 shell pm path $Package | Select-Object -First 1).Trim()
 if($line -notmatch '^package:(/data/app/[A-Za-z0-9_~+=./-]+/base\.apk)$'){throw 'Unexpected installed APK path'}
 $remotePath=$Matches[1]
 $result=((& $AdbPath -s emulator-5554 shell sha256sum $remotePath | Out-String).Trim() -split '\s+')[0]
 if($result -notmatch '^[0-9a-f]{64}$'){throw 'Installed APK hash unavailable'}
 return $result
}
$installedMain=Installed-ApkHash 'com.workpasshub.android.debug'
$installedTest=Installed-ApkHash 'com.workpasshub.android.debug.test'
$oldFont=(& $AdbPath -s emulator-5554 shell settings get system font_scale | Out-String).Trim()
$oldSize=(& $AdbPath -s emulator-5554 shell wm size | Out-String).Trim()
$oldDensity=(& $AdbPath -s emulator-5554 shell wm density | Out-String).Trim()
$displayChanged=$false
$started=Get-Date
$process=$null
$proxy=$null
$proxyPort=$null
$networkProof=Join-Path $directory "network-transport-$Locale-$attempt.ndjson"
$dropProof=Join-Path $directory "drop-response-$Locale-$attempt.ndjson"
function Start-LocalProxy([int]$Port,[int]$Index){
 $script=Join-Path $PSScriptRoot 'm3b2-read-network-proxy.cjs'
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
 $script=Join-Path $PSScriptRoot 'm3b2-drop-response-proxy.cjs'
 $stdout=Join-Path $directory "drop-proxy-$Locale-$attempt.stdout.txt"
 $stderr=Join-Path $directory "drop-proxy-$Locale-$attempt.stderr.txt"
 $argv=@(('"'+$script+'"'),"port=$Port","upstream=$HostPort",("company="+$settings.companyId),'action=acknowledge',('"log='+$dropProof+'"'))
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
 if($Phase -eq 'density'){
   $displayChanged=$true
   & $AdbPath -s emulator-5554 shell wm size 840x1890
   & $AdbPath -s emulator-5554 shell wm density 420
   & $AdbPath -s emulator-5554 shell settings put system font_scale 1.3
   Start-Sleep -Milliseconds 600
 }
 if($Phase -eq 'lose'){
   $proxyPort=if($HostPort -in @(3218,3228)){$reservedPort=if($HostPort -eq 3218){3220}else{3230};if(-not(Get-NetTCPConnection -LocalPort $reservedPort -State Listen -ErrorAction SilentlyContinue)){$reservedPort}}else{3213..3299|Where-Object{-not(Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue)}|Select-Object -First 1}
   if(-not $proxyPort){throw 'No free isolated response proxy port'}
   $proxy=Start-ResponseProxy $proxyPort
   & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$proxyPort"
 }
 if($Phase -eq 'network'){
   # Stopping our transparent proxy closes established keep-alive sockets as well.
   # Removing only adb reverse does not reliably close existing connections.
   $proxyPort=if($HostPort -in @(3218,3228)){$reservedPort=if($HostPort -eq 3218){3219}else{3229};if(-not(Get-NetTCPConnection -LocalPort $reservedPort -State Listen -ErrorAction SilentlyContinue)){$reservedPort}}else{3213..3299|Where-Object{-not(Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue)}|Select-Object -First 1}
   if(-not $proxyPort){throw 'No free dedicated local QA proxy port'}
   $proxy=Start-LocalProxy $proxyPort 1
   & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$proxyPort"
   & $AdbPath -s emulator-5554 shell "echo waiting > $external/qa-m3b2-network.txt"
   $process=Start-Process -FilePath $AdbPath -ArgumentList @('-s','emulator-5554','shell',('"'+$remote+'"')) -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError $err
   $limit=(Get-Date).AddMinutes(4)
   $disconnected=$false
   $restored=$false
   while(-not $process.HasExited -and (Get-Date) -lt $limit){
     $stage=(& $AdbPath -s emulator-5554 shell cat "$external/qa-m3b2-network.txt" 2>$null | Out-String).Trim()
     if($stage -eq 'ready' -and -not $disconnected){
       Stop-Process -Id $proxy.Id
       $proxy.WaitForExit(5000)|Out-Null
       $proxy=$null
       [ordered]@{event='proxy_stopped_connections_closed';port=$proxyPort;at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
       & $AdbPath -s emulator-5554 shell "echo offline > $external/qa-m3b2-network.txt"
       $disconnected=$true
     }
     if($stage -eq 'observed' -and -not $restored){
       [ordered]@{event='app_observed_read_error_and_cleared_detail';at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof
       $proxy=Start-LocalProxy $proxyPort 2
       & $AdbPath -s emulator-5554 shell "echo online > $external/qa-m3b2-network.txt"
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
   if($Phase -eq 'revoke'){& $AdbPath -s emulator-5554 shell "echo waiting > $external/qa-m3b2-revoke.txt"}
   # Never print the command: private local credentials are arguments, not evidence.
   $output=& $AdbPath -s emulator-5554 shell $remote
   $output | Set-Content -LiteralPath $log
 }
 $output | Write-Output
 $text=$output -join [Environment]::NewLine
 $passed=Test-AndroidInstrumentationResult -Text $text -Selector "com.workpasshub.android.LivePayrollAdjustmentsQaTest#$($methods[$Phase])"
 if($Phase -eq 'lose'){
   $drops=@(if(Test-Path $dropProof){Get-Content -LiteralPath $dropProof|ForEach-Object{$_|ConvertFrom-Json}|Where-Object{$_.event -eq 'response_truncated_after_upstream_commit'}})
   if($drops.Count -ne 1){$passed=$false}
 }
 if($Phase -eq 'recover' -and $passed){
   $prior=Get-ChildItem -LiteralPath $directory -Filter "drop-response-$Locale-*.ndjson"|Sort-Object LastWriteTime -Descending|Select-Object -First 1
   if(-not $prior){throw 'No recorded upstream commit proof for this locale'}
   $drop=Get-Content -LiteralPath $prior.FullName|ForEach-Object{$_|ConvertFrom-Json}|Where-Object{$_.event -eq 'response_truncated_after_upstream_commit'}|Select-Object -Last 1
   $restored=(& $AdbPath -s emulator-5554 shell cat "$external/qa-m3b2-recovery-proof.json"|Out-String)|ConvertFrom-Json
   $same=($restored.recovered -eq $true) -and ($drop.requestKeyHash -eq $restored.requestKeyHash) -and ($drop.forwardedBodyHash -eq $restored.forwardedBodyHash) -and ($drop.targetIdHash -eq $restored.targetIdHash)
   [ordered]@{matched=$same;requestKeyHash=$restored.requestKeyHash;bodyHash=$restored.forwardedBodyHash;targetIdHash=$restored.targetIdHash;locale=$Locale;at=(Get-Date).ToString('o')}|ConvertTo-Json|Set-Content (Join-Path $directory "receipt-proof-$Locale-$attempt.json")
   if(-not $same){$passed=$false}
 }
 if($Phase -in @('legacy_recover','legacy_receipt') -and $passed){
   $prior=Get-ChildItem -LiteralPath $directory -Filter 'drop-response-zh-CN-upgrade-*.ndjson'|Sort-Object LastWriteTime -Descending|Select-Object -First 1
   if(-not $prior){throw 'No original 0.13 upstream commit proof'}
   $drop=Get-Content -LiteralPath $prior.FullName|ForEach-Object{$_|ConvertFrom-Json}|Where-Object{$_.event -eq 'response_truncated_after_upstream_commit'}|Select-Object -Last 1
   $proofName=if($Phase -eq 'legacy_receipt'){'qa-m3b2-original-receipt-proof.json'}else{'qa-m3b2-legacy-recovery-proof.json'}
   $restored=(& $AdbPath -s emulator-5554 shell cat "$external/$proofName"|Out-String)|ConvertFrom-Json
   $expectedState=if($Phase -eq 'legacy_receipt'){$restored.readback -eq $true}else{$restored.recovered -eq $true}
   $same=$expectedState -and ($drop.requestKeyHash -eq $restored.requestKeyHash) -and ($drop.forwardedBodyHash -eq $restored.forwardedBodyHash) -and ($drop.targetIdHash -eq $restored.targetIdHash)
   [ordered]@{matched=$same;requestKeyHash=$restored.requestKeyHash;bodyHash=$restored.forwardedBodyHash;targetIdHash=$restored.targetIdHash;at=(Get-Date).ToString('o')}|ConvertTo-Json|Set-Content (Join-Path $directory "legacy-receipt-proof-$attempt.json")
   if(-not $same){$passed=$false}
 }
 $evidence=Join-Path $directory "ui-$Phase-$Locale-$attempt-evidence"
 New-Item -ItemType Directory -Path $evidence -Force | Out-Null
 $prefix="qa-m3b2-$Phase-$($Locale.Split('-')[0])-$attempt-"
 $screenshots=@(& $AdbPath -s emulator-5554 shell ls "$external/" | ForEach-Object { $_.Trim() } | Where-Object { $_.StartsWith($prefix) -and $_ -match '^qa-m3b2-[A-Za-z0-9_.-]+\.png$' })
 foreach($name in $screenshots){
   $target=Join-Path $evidence $name
   & $AdbPath -s emulator-5554 pull "$external/$name" $target 2>&1 | Out-String | Write-Output
   if($LASTEXITCODE -ne 0 -or -not(Test-Path -LiteralPath $target)){$passed=$false}
 }
 if($screenshots.Count -eq 0){$passed=$false}
 [ordered]@{attempt=$attempt;phase=$Phase;locale=$Locale;passed=$passed;screenshotCount=$screenshots.Count;startedAt=$started.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);device='Android 36 x86_64 emulator';serverCandidate=$ServerCandidate;hostPort=$HostPort;installedMainApkSha256=$installedMain;installedTestApkSha256=$installedTest;fontScale=((& $AdbPath -s emulator-5554 shell settings get system font_scale|Out-String).Trim());displaySize=((& $AdbPath -s emulator-5554 shell wm size|Out-String).Trim());displayDensity=((& $AdbPath -s emulator-5554 shell wm density|Out-String).Trim());caseFile=[IO.Path]::GetFileName($CasesPath);capturedCaseFile=[IO.Path]::GetFileName($caseSnapshot);caseSha256=$caseSha256;deviceCaseSha256=$deviceCaseHash;mainApkSha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '../app/build/outputs/apk/debug/app-debug.apk') -Algorithm SHA256).Hash.ToLowerInvariant();testApkSha256=(Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '../app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk') -Algorithm SHA256).Hash.ToLowerInvariant()}|ConvertTo-Json -Compress|Add-Content (Join-Path $directory 'ui-attempts.ndjson')
 if(-not $passed){throw "M3B2a UI phase failed: $log"}
}finally{
 if($displayChanged){
   if($oldSize -match 'Override size: ([0-9]+x[0-9]+)'){& $AdbPath -s emulator-5554 shell wm size $Matches[1]}else{& $AdbPath -s emulator-5554 shell wm size reset}
   if($oldDensity -match 'Override density: ([0-9]+)'){& $AdbPath -s emulator-5554 shell wm density $Matches[1]}else{& $AdbPath -s emulator-5554 shell wm density reset}
   if($oldFont -match '^[0-9.]+$'){& $AdbPath -s emulator-5554 shell settings put system font_scale $oldFont}else{& $AdbPath -s emulator-5554 shell settings delete system font_scale}
 }
 & $AdbPath -s emulator-5554 reverse tcp:3108 "tcp:$HostPort"
 if($process -and -not $process.HasExited){Stop-Process -Id $process.Id}
 if($proxy -and -not $proxy.HasExited){Stop-Process -Id $proxy.Id}
 if($Phase -eq 'network'){[ordered]@{event='qa_proxy_closed_and_direct_reverse_restored';at=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Add-Content $networkProof}
}
