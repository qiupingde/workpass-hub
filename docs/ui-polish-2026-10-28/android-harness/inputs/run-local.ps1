param([Parameter(Mandatory=$true)][string]$Class,[string]$Locale='zh-CN',[switch]$KeepData,[string]$AdbPath)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$adb=if($AdbPath){$AdbPath}elseif($env:ANDROID_SDK_ROOT){Join-Path $env:ANDROID_SDK_ROOT 'platform-tools/adb.exe'}else{'adb'}
$state=Get-Content work/qa-2026-10-26/android-private-state.json -Raw|ConvertFrom-Json
$dir=Join-Path $repo 'work/qa-2026-10-26/android'
New-Item -ItemType Directory -Path $dir -Force|Out-Null
$attempt=Get-Date -Format 'HHmmss'
$log=Join-Path $dir "$Class-$attempt.txt"
& $adb -s emulator-5554 reverse tcp:3108 tcp:3108
if($KeepData){& $adb -s emulator-5554 shell am force-stop com.workpasshub.android.debug}else{& $adb -s emulator-5554 shell pm clear com.workpasshub.android.debug}
& $adb -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale
$date=[DateTime]::Today.AddDays(60+((Get-Date).Minute*7)).ToString('yyyy-MM-dd')
$params=@('-s','emulator-5554','shell','am','instrument','-w','-r','-e','class',"com.workpasshub.android.$Class",'-e','qa','true','-e','server','http://127.0.0.1:3108','-e','email',$state.accounts.employee.email,'-e','password',$state.password,'-e','companyId',$state.companyId,'-e','companyName',$state.companyName,'-e','companyBName',$state.companyBName,'-e','personName',$state.personName,'-e','siteName',$state.siteName,'-e','allowWrites','true','-e','camera','true','-e','cameraEnroll','true','-e','leaveDate',$date)
foreach($role in @('admin','hr','foreman','employee','finance','caseworker')){$params+=@('-e',"${role}Email",$state.accounts.$role.email)}
$params+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
$start=Get-Date
$remote=($params[3..($params.Count-1)]|ForEach-Object {if($_.Contains("'")){throw 'Unsupported single quote in local QA argument'}; "'$_'"}) -join ' '
$output=& $adb -s emulator-5554 shell $remote
$output|Tee-Object $log
$pass=Test-AndroidInstrumentationResult -Text ($output -join [Environment]::NewLine) -Selector "com.workpasshub.android.$Class"
$result=[ordered]@{scenario=$Class;locale=$Locale;startedAt=$start.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$start).TotalSeconds,2);passed=$pass;log=[IO.Path]::GetFileName($log);company=$state.companyName;device='Android 36 x86_64 headless emulator';leaveDate=$date}
$result|ConvertTo-Json -Compress|Add-Content (Join-Path $dir 'results.ndjson')
$evidence=Join-Path $dir "$Class-$attempt-evidence"
& $adb -s emulator-5554 pull /sdcard/Android/data/com.workpasshub.android.debug/files/ $evidence 2>&1 | Out-String | Write-Output
if(-not $pass){throw "QA scenario failed: $Class. See $log"}
