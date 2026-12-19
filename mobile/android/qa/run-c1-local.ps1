param(
 [Parameter(Mandatory=$true)][string]$ParamsPath,
 [Parameter(Mandatory=$true)][string]$AdbPath,
 [ValidateSet('prepare','lose-response','resume','resume-tail','role-readback','readback')][string]$Phase,
 [ValidateSet('zh-CN','en-US')][string]$Locale='zh-CN'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108' -or $settings.batch -ne 'true'){throw 'Only explicitly enabled local batch QA is permitted'}
foreach($key in @('reviewerNumber','employeeNumber','hrNumber','password','companyId','companyName','companySearch','siteId','batchDate')){if(-not $settings.$key){throw "Missing private argument: $key"}}
if((& $AdbPath -s emulator-5554 shell getprop ro.kernel.qemu).Trim() -ne '1'){throw 'Isolated emulator only'}
$sdk=[int]((& $AdbPath -s emulator-5554 shell getprop ro.build.version.sdk).Trim())
$directory=Join-Path $repo 'work/m2c/android'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$attempt=Get-Date -Format 'HHmmss'
$log=Join-Path $directory "ui-$Phase-$Locale-$attempt.txt"
$proxy=$null
& $AdbPath -s emulator-5554 shell am force-stop com.workpasshub.android.debug
if($sdk -ge 33){& $AdbPath -s emulator-5554 shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale}
& $AdbPath -s emulator-5554 shell svc wifi enable
& $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
try {
 if($Phase -eq 'lose-response'){
   $proxyScript=Join-Path $PSScriptRoot 'drop-response-proxy.cjs'
   $proxyLog=Join-Path $directory "proxy-$Locale-$attempt.ndjson"
   if(Get-NetTCPConnection -LocalPort 3112 -State Listen -ErrorAction SilentlyContinue){throw 'Local proxy port already occupied; do not replace it'}
   $proxy=Start-Process -FilePath (Get-Command node).Source -ArgumentList @($proxyScript,'port=3112','target=3108',"company=$($settings.companyId)","log=$proxyLog") -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $directory "proxy-$Locale-$attempt.stdout.txt") -RedirectStandardError (Join-Path $directory "proxy-$Locale-$attempt.stderr.txt")
   $ready=$false
   for($i=0;$i -lt 30;$i++){if((Test-Path $proxyLog) -and ((Get-Content -LiteralPath $proxyLog -Raw) -match 'proxy_ready')){$ready=$true;break};Start-Sleep -Milliseconds 100}
   if(-not $ready){throw 'Local proxy did not become ready'}
   & $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3112
 }
 $arguments=@('am','instrument','-w','-r','-e','class','com.workpasshub.android.LiveTimeBatchQaTest','-e','phase',$Phase)
 foreach($key in @('server','batch','reviewerNumber','employeeNumber','hrNumber','password','companyId','companyName','companySearch','siteId','batchDate','selectionMode')){if($settings.$key){$arguments+=@('-e',$key,[string]$settings.$key)}}
 $arguments+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
 $remote=($arguments|ForEach-Object{if($_.Contains("'")){throw 'Quote unsupported in private argument'};"'$_'"}) -join ' '
 $started=Get-Date
 # Never echo this command: its argument values include isolated local credentials.
 $output=& $AdbPath -s emulator-5554 shell $remote
 $output | Tee-Object -FilePath $log
 $text=$output -join [Environment]::NewLine
 $passed=Test-AndroidInstrumentationResult -Text $text -Selector 'com.workpasshub.android.LiveTimeBatchQaTest'
 [ordered]@{phase=$Phase;requestedLocale=$Locale;localeApplied=($sdk -ge 33);passed=$passed;startedAt=$started.ToString('o');durationSeconds=[math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);device="Android API $sdk emulator"}|ConvertTo-Json -Compress|Add-Content (Join-Path $directory 'ui-attempts.ndjson')
 $evidence=Join-Path $directory "ui-$Phase-$Locale-$attempt-evidence"
 & $AdbPath -s emulator-5554 pull /sdcard/Android/data/com.workpasshub.android.debug/files/ $evidence 2>&1 | Out-String | Write-Output
 if(-not $passed){throw "C1 UI phase failed: $log"}
} finally {
 & $AdbPath -s emulator-5554 reverse tcp:3108 tcp:3108
 if($proxy -and -not $proxy.HasExited){Stop-Process -Id $proxy.Id}
}
