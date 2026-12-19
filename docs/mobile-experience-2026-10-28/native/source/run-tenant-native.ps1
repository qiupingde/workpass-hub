param(
  [Parameter(Mandatory=$true)][ValidateSet('standard','firstPasswordChange','densePages','joinOtherCompany')][string]$Phase,
  [Parameter(Mandatory=$true)][string]$AppApk,
  [Parameter(Mandatory=$true)][string]$TestApk,
  [string]$PayrollId = '',
  [string]$PayrollMonth = '',
  [string]$LeavePolicyId = '',
  [string]$ExpectedVersion = '0.15.0',
  [string]$FixturePath = '',
  [ValidateRange(1024,65535)][int]$TargetPort = 3288,
  [switch]$Install
)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$adb='C:/Users/Administrator/Documents/Codex/2026-10-26/new-chat/work/android-sdk/platform-tools/adb.exe'
$serial='emulator-5554'
$package='com.workpasshub.android.debug'
if(!$FixturePath){$FixturePath=Join-Path $PSScriptRoot 'fixture.private.json'}
$fixture=Get-Content -LiteralPath $FixturePath -Raw | ConvertFrom-Json
$method=switch($Phase){
  'standard' {'liveCompanyEmployeeLoginThemeAndRememberedCompany'}
  'firstPasswordChange' {'firstPasswordChangeThenEmployeeLogin'}
  'densePages' {'liveDensePayrollAndLeaveDisclosures'}
  'joinOtherCompany' {'liveJoinOtherCompanyReturnsToSearch'}
}
$selector='com.workpasshub.android.LiveTenantLoginQaTest#'+$method
$attempt=(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'-'+$Phase
$destination=Join-Path $PSScriptRoot ('native-'+$attempt)
New-Item -ItemType Directory -Path $destination -Force | Out-Null
. (Join-Path $repo 'mobile/android/qa/instrumentation-result.ps1')
$appHash=(Get-FileHash -LiteralPath $AppApk -Algorithm SHA256).Hash.ToLowerInvariant()
$testHash=(Get-FileHash -LiteralPath $TestApk -Algorithm SHA256).Hash.ToLowerInvariant()
if($Install){
  $appOutput=(& $adb -s $serial install -r $AppApk 2>&1 | Out-String)
  if($LASTEXITCODE -ne 0 -or $appOutput -notmatch 'Success'){throw 'App APK installation failed'}
  $testOutput=(& $adb -s $serial install -r $TestApk 2>&1 | Out-String)
  if($LASTEXITCODE -ne 0 -or $testOutput -notmatch 'Success'){throw 'Test APK installation failed'}
}
& $adb -s $serial reverse tcp:3108 "tcp:$TargetPort" | Out-Null
if($LASTEXITCODE -ne 0){throw 'ADB reverse failed'}
$values=[ordered]@{class=$selector;phase=$Phase;companyId=$fixture.companyId;companyName=$fixture.companyName;companyCode=$fixture.companyCode;attempt=$attempt;expectedVersion=$ExpectedVersion}
if($Phase -eq 'firstPasswordChange'){
  $values.employeeNumber=$fixture.first.employeeNumber
  $values.initialPassword=$fixture.first.password
  $values.newPassword=$fixture.first.newPassword
}else{
  $values.employeeNumber=$fixture.normal.employeeNumber
  $values.password=$fixture.normal.password
}
if($Phase -eq 'densePages'){
  if(!$PayrollId -or !$PayrollMonth){throw 'Dense page scenario requires PayrollId and PayrollMonth'}
  $values.payrollId=$PayrollId;$values.payrollMonth=$PayrollMonth
  if($LeavePolicyId){$values.leavePolicyId=$LeavePolicyId}
}
function Quote-Android([string]$value){return "'"+$value.Replace("'", "'\''")+"'"}
function Get-InstalledHash([string]$name){
  $apkPath=((& $adb -s $serial shell pm path $name | Select-Object -First 1) -replace '^package:','').Trim()
  if($apkPath -notmatch '^/data/app/[A-Za-z0-9/_+=.~-]+/base\.apk$'){throw 'Unexpected installed APK path'}
  $hashOutput=(& $adb -s $serial shell ('sha256sum '+(Quote-Android $apkPath)) | Out-String).Trim()
  if($hashOutput -notmatch '^([a-fA-F0-9]{64})\s'){throw 'Installed APK hash unavailable'}
  return $Matches[1].ToLowerInvariant()
}
$deviceAppHash=Get-InstalledHash $package
$deviceTestHash=Get-InstalledHash ($package+'.test')
if($deviceAppHash -ne $appHash -or $deviceTestHash -ne $testHash){throw 'Installed APKs differ from requested candidate'}
$runnerHash=(Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant()
$display=[ordered]@{size=(& $adb -s $serial shell wm size | Out-String).Trim();density=(& $adb -s $serial shell wm density | Out-String).Trim();fontScale=(& $adb -s $serial shell settings get system font_scale | Out-String).Trim();locale=(& $adb -s $serial shell cmd locale get-app-locales $package | Out-String).Trim()}
$parts=[Collections.Generic.List[string]]::new()
$parts.Add('am');$parts.Add('instrument');$parts.Add('-w');$parts.Add('-r')
foreach($key in $values.Keys){$parts.Add('-e');$parts.Add((Quote-Android $key));$parts.Add((Quote-Android ([string]$values[$key])))}
$parts.Add('com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner')
$remoteCommand=$parts -join ' '
$start=[DateTimeOffset]::UtcNow.ToString('o')
$raw=(& $adb -s $serial shell $remoteCommand 2>&1 | Out-String)
$exitCode=$LASTEXITCODE
# Preserve a private raw log, but never print it or secret command arguments.
[IO.File]::WriteAllText((Join-Path $destination 'instrumentation.private.txt'),$raw)
$redacted=$raw
foreach($secret in @($fixture.normal.password,$fixture.first.password,$fixture.first.newPassword)){
  if($secret){$redacted=$redacted.Replace([string]$secret,'[REDACTED]')}
}
[IO.File]::WriteAllText((Join-Path $destination 'instrumentation.txt'),$redacted)
$passed=$exitCode -eq 0 -and (Test-AndroidInstrumentationResult -Text $redacted -Selector $selector)
$remote='/sdcard/Android/data/'+$package+'/files/'
$names=(& $adb -s $serial shell ls $remote 2>$null) | Where-Object {$_ -match ('^qa-tenant-'+[regex]::Escape($attempt)+'(?:-|\.)')}
foreach($name in $names){
  & $adb -s $serial pull ($remote+$name.Trim()) (Join-Path $destination $name.Trim()) 2>&1 | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Evidence pull failed'}
}
$result=[ordered]@{phase=$Phase;selector=$selector;attempt=$attempt;device=$serial;startedAt=$start;endedAt=[DateTimeOffset]::UtcNow.ToString('o');appApkSha256=$appHash;testApkSha256=$testHash;deviceAppSha256=$deviceAppHash;deviceTestSha256=$deviceTestHash;runnerSha256=$runnerHash;display=$display;instrumentationExitCode=$exitCode;passed=$passed;evidenceFiles=@($names).Count;source="real-$TargetPort-service";credentialValues='omitted'}
$result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $destination 'result.json') -Encoding utf8
$result | ConvertTo-Json -Depth 6
if(!$passed){exit 2}
