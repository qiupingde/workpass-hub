param(
  [Parameter(Mandatory=$true)][string]$ParamsPath,
  [Parameter(Mandatory=$true)][string]$AdbPath,
  [ValidateSet('prepare','prepare-next','prepare-language','offline-start','offline-restart','recover','corrections','gps')][string]$Phase,
  [ValidateSet('zh-CN','en-US')][string]$Locale='zh-CN'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108' -or $settings.attendance -ne 'true'){throw 'Only the explicitly enabled isolated local attendance fixture is allowed'}
foreach($key in @('employeeEmail','hrEmail','password','companyId','companyName','personId')){if(-not $settings.$key){throw "Missing private QA argument: $key"}}
if((& $AdbPath -s emulator-5554 shell getprop ro.kernel.qemu).Trim() -ne '1'){throw 'This runner is restricted to the isolated emulator'}
$directory=Join-Path $repo 'work/m2b/android'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$attempt=Get-Date -Format 'HHmmss'
$log=Join-Path $directory "LiveAttendanceQaTest-$Phase-$Locale-$attempt.txt"
if($Phase -eq 'prepare'){
  & $AdbPath -s emulator-5554 shell svc wifi enable
  & $AdbPath -s emulator-5554 shell svc data enable
  & $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
  & $AdbPath -s emulator-5554 shell pm clear com.workpasshub.android.debug
  & $AdbPath -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale
} elseif($Phase -in @('offline-start','offline-restart')) {
  & $AdbPath -s emulator-5554 shell am force-stop com.workpasshub.android.debug
  & $AdbPath -s emulator-5554 reverse --remove tcp:3108 2>$null
  & $AdbPath -s emulator-5554 shell svc wifi disable
  & $AdbPath -s emulator-5554 shell svc data disable
} else {
  & $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
  & $AdbPath -s emulator-5554 shell svc wifi enable
  & $AdbPath -s emulator-5554 shell svc data enable
  if($Phase -eq 'prepare-language'){
    & $AdbPath -s emulator-5554 shell am force-stop com.workpasshub.android.debug
    & $AdbPath -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale
  }
}
$class=if($Phase -eq 'corrections'){'com.workpasshub.android.LiveAttendanceCorrectionQaTest'}elseif($Phase -eq 'gps'){'com.workpasshub.android.LiveAttendanceGpsQaTest'}else{'com.workpasshub.android.LiveAttendanceQaTest'}
$arguments=@('am','instrument','-w','-r','-e','class',$class,'-e','phase',$Phase)
if($Phase -eq 'corrections'){$arguments+=@('-e','attendanceCorrection','true');if(-not $settings.correctionDate){throw 'Missing isolated correction date'}}
foreach($key in @('server','attendance','employeeEmail','hrEmail','reviewerEmail','password','companyId','companyName','personId','correctionDate')){if($settings.$key){$arguments+=@('-e',$key,[string]$settings.$key)}}
$arguments+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
$remote=($arguments | ForEach-Object {if($_.Contains("'")){throw 'Single quotes unsupported in private QA arguments'}; "'$_'"}) -join ' '
$started=Get-Date
# This command contains local credentials. Never echo it or include it in public evidence.
$output=& $AdbPath -s emulator-5554 shell $remote
$output | Tee-Object -FilePath $log
$report=$output -join [Environment]::NewLine
$pass=Test-AndroidInstrumentationResult -Text $report -Selector $class
[ordered]@{scenario='LiveAttendanceQaTest';phase=$Phase;locale=$Locale;passed=$pass;startedAt=$started.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);device='Android 36 x86_64 headless emulator'} | ConvertTo-Json -Compress | Add-Content (Join-Path $directory 'results.ndjson')
$evidence=Join-Path $directory "LiveAttendanceQaTest-$Phase-$Locale-$attempt-evidence"
& $AdbPath -s emulator-5554 pull /sdcard/Android/data/com.workpasshub.android.debug/files/ $evidence 2>&1 | Out-String | Write-Output
if(-not $pass){throw "M2-B UI phase failed. See $log"}
