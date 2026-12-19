param(
  [string]$Class='LiveConflictQaTest',
  [Parameter(Mandatory=$true)][string]$ParamsPath,
  [Parameter(Mandatory=$true)][string]$AdbPath,
  [string]$Locale='zh-CN'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
if($Class -notmatch '^[A-Za-z][A-Za-z0-9]*(#[A-Za-z][A-Za-z0-9]*)?$'){throw 'Invalid instrumentation class'}
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108'){throw 'Only the isolated local QA service is allowed'}
foreach($key in @('email','password','companyId','companyName','allowWrites')){if(-not $settings.$key){throw "Missing private QA argument: $key"}}
if($Class -like 'LiveConflictQaTest*'){
  foreach($key in @('conflicts','reviewerEmail','hrEmail','leaveA','timeA','leaveB','timeB','dateB')){if(-not $settings.$key){throw "Missing M1 QA argument: $key"}}
  if($settings.allowWrites -ne 'true' -or $settings.conflicts -ne 'true'){throw 'The isolated conflict scenario must be explicitly enabled'}
}
$directory=Join-Path $repo 'work/m1-conflicts/android'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$attempt=Get-Date -Format 'HHmmss'
$log=Join-Path $directory "$Class-$Locale-$attempt.log"
& $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
& $AdbPath -s emulator-5554 shell pm clear com.workpasshub.android.debug
& $AdbPath -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale
$arguments=@('am','instrument','-w','-r','-e','class',"com.workpasshub.android.$Class")
foreach($property in $settings.psobject.Properties){$arguments+=@('-e',$property.Name,[string]$property.Value)}
$arguments+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
$remote=($arguments | ForEach-Object {if($_.Contains("'")){throw 'Single quotes are unsupported in local QA arguments'}; "'$_'"}) -join ' '
$started=Get-Date
# Do not print the assembled command: it contains private local test credentials.
$output=& $AdbPath -s emulator-5554 shell $remote
$output | Tee-Object -FilePath $log
$report=$output -join [Environment]::NewLine
$pass=Test-AndroidInstrumentationResult -Text $report -Selector "com.workpasshub.android.$Class"
$record=[ordered]@{scenario=$Class;locale=$Locale;passed=$pass;startedAt=$started.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);device='Android 36 x86_64 headless emulator'}
$record | ConvertTo-Json -Compress | Add-Content (Join-Path $directory 'results.ndjson')
$evidence=Join-Path $directory "$Class-$Locale-$attempt-evidence"
& $AdbPath -s emulator-5554 pull /sdcard/Android/data/com.workpasshub.android.debug/files/ $evidence 2>&1 | Out-String | Write-Output
if(-not $pass){throw "M1 UI scenario failed. See $log"}

