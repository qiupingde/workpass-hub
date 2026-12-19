param(
  [Parameter(Mandatory=$true)][string]$ParamsPath,
  [Parameter(Mandatory=$true)][string]$AdbPath,
  [ValidateSet('zh-CN','en-US')][string]$Locale='zh-CN'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108' -or $settings.scheduling -ne 'true'){throw 'Only the explicitly enabled isolated local scheduling fixture is allowed'}
foreach($key in @('employeeEmail','reviewerEmail','password','companyId','companyName','personId')){if(-not $settings.$key){throw "Missing private QA argument: $key"}}
$directory=Join-Path $repo 'work/m2a/android'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$attempt=Get-Date -Format 'HHmmss'
$log=Join-Path $directory "LiveSchedulingQaTest-$Locale-$attempt.txt"
& $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
& $AdbPath -s emulator-5554 shell pm clear com.workpasshub.android.debug
& $AdbPath -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale
$arguments=@('am','instrument','-w','-r','-e','class','com.workpasshub.android.LiveSchedulingQaTest')
foreach($property in $settings.psobject.Properties){$arguments+=@('-e',$property.Name,[string]$property.Value)}
$arguments+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
$remote=($arguments | ForEach-Object {if($_.Contains("'")){throw 'Single quotes are unsupported in local QA arguments'}; "'$_'"}) -join ' '
$started=Get-Date
# The assembled command contains private local credentials and must never be logged.
$output=& $AdbPath -s emulator-5554 shell $remote
$output | Tee-Object -FilePath $log
$report=$output -join [Environment]::NewLine
$pass=Test-AndroidInstrumentationResult -Text $report -Selector 'com.workpasshub.android.LiveSchedulingQaTest'
[ordered]@{scenario='LiveSchedulingQaTest';locale=$Locale;passed=$pass;startedAt=$started.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);device='Android 36 x86_64 headless emulator'} | ConvertTo-Json -Compress | Add-Content (Join-Path $directory 'results.ndjson')
$evidence=Join-Path $directory "LiveSchedulingQaTest-$Locale-$attempt-evidence"
& $AdbPath -s emulator-5554 pull /sdcard/Android/data/com.workpasshub.android.debug/files/ $evidence 2>&1 | Out-String | Write-Output
if(-not $pass){throw "M2-A UI scenario failed. See $log"}
