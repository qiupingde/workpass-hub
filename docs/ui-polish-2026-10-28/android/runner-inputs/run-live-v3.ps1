param(
 [Parameter(Mandatory=$true)][string]$ParamsPath,
 [string]$Class='LiveVisualAcceptanceQaTest#liveRoleModuleNavigationAndVisualStates',
 [ValidateSet('emulator-5554','emulator-5556','emulator-5558')][string]$Serial='emulator-5554',
 [ValidateSet('en-US','zh-CN')][string]$Locale='en-US',
 [ValidateSet('no','yes')][string]$Night='no',
 [switch]$Narrow,
 [string]$Phase='',
 [ValidateSet(3228,3230)][int]$TransportPort=3228
)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location $repo
$adb='C:/Users/Administrator/Documents/Codex/2026-10-26/new-chat/work/android-sdk/platform-tools/adb.exe'
if($Class -notmatch '^[A-Za-z][A-Za-z0-9]*(#[A-Za-z][A-Za-z0-9]*)?$'){throw 'Invalid test class'}
$settings=Get-Content -LiteralPath $ParamsPath -Raw | ConvertFrom-Json
if($settings.server -ne 'http://127.0.0.1:3108'){throw 'Local explicit fixture only'}
if((& $adb -s $Serial shell getprop ro.kernel.qemu).Trim() -ne '1'){throw 'Emulator required'}
$dir=Join-Path $repo 'work/ui-polish/android'
$attempt=Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$log=Join-Path $dir "native-$Serial-$($settings.role)-$Locale-$attempt.txt"
$evidence=Join-Path $dir "evidence-$attempt"
New-Item -ItemType Directory -Path $evidence | Out-Null
$oldFont=(& $adb -s $Serial shell settings get system font_scale|Out-String).Trim()
$sdk=[int]((& $adb -s $Serial shell getprop ro.build.version.sdk|Out-String).Trim())
function InstalledHash([string]$Package){
 $line=(& $adb -s $Serial shell pm path $Package|Select-Object -First 1).Trim()
 if($line -notmatch '^package:(/data/app/[A-Za-z0-9_~+=./-]+/base\.apk)$'){throw 'Unknown package path'}
 return (((& $adb -s $Serial shell sha256sum $Matches[1]|Out-String).Trim()) -split '\s+')[0]
}
$main=InstalledHash 'com.workpasshub.android.debug';$test=InstalledHash 'com.workpasshub.android.debug.test'
if($Phase -in @('offline-start','offline-restart')){
 & $adb -s $Serial reverse --remove tcp:3108 2>$null
 & $adb -s $Serial shell svc wifi disable
 & $adb -s $Serial shell svc data disable
}else{
 & $adb -s $Serial shell svc wifi enable
 & $adb -s $Serial shell svc data enable
 & $adb -s $Serial reverse tcp:3108 "tcp:$TransportPort"
}
& $adb -s $Serial shell am force-stop com.workpasshub.android.debug
if($sdk -ge 33){& $adb -s $Serial shell cmd locale set-app-locales com.workpasshub.android.debug --user 0 --locales $Locale}
elseif($Locale -ne 'en-US'){throw 'Older OS locale must be configured explicitly before a localized run'}
& $adb -s $Serial shell cmd uimode night $Night
if($Narrow){& $adb -s $Serial shell wm size 840x1890; & $adb -s $Serial shell wm density 420; & $adb -s $Serial shell settings put system font_scale 1.3}
$arguments=@('am','instrument','-w','-r','-e','class',"com.workpasshub.android.$Class",'-e','attempt',$attempt)
if($Phase){$arguments+=@('-e','phase',$Phase)}
foreach($prop in $settings.psobject.Properties){$arguments+=@('-e',$prop.Name,[string]$prop.Value)}
$arguments+='com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner'
$remote=($arguments|ForEach-Object{if($_.Contains("'") -or $_.Contains('"')){throw 'Quotes unsupported in local arguments'};"'$_'"}) -join ' '
$started=Get-Date
$epoch=(& $adb -s $Serial shell date +%s|Out-String).Trim()
try{
 $output=& $adb -s $Serial shell $remote
 $output | Set-Content -LiteralPath $log -Encoding utf8
 $report=$output -join [Environment]::NewLine
 $pass=($report -match 'OK \([1-9][0-9]* tests?\)') -and ($report -notmatch 'INSTRUMENTATION_STATUS_CODE: -[34]')
 $external='/sdcard/Android/data/com.workpasshub.android.debug/files'
 $pattern=if($Class -like 'LiveVisualAcceptanceQaTest*'){"qa-visual-*$attempt*"}else{'qa-*'}
 $names=& $adb -s $Serial shell "find $external -maxdepth 1 -type f -name '$pattern'"
 foreach($name in $names){
  $name=$name.Trim();if($name -notmatch '^/sdcard/Android/data/com.workpasshub.android.debug/files/qa-[A-Za-z0-9_.-]+\.(png|json)$'){continue}
  $mtime=[long]((& $adb -s $Serial shell stat -c %Y $name|Out-String).Trim())
  if($mtime -ge [long]$epoch){& $adb -s $Serial pull $name $evidence 2>&1 | Out-Null}
 }
 $record=[ordered]@{runnerSha256=(Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant();class=$Class;role=$settings.role;locale=$Locale;sdk=$sdk;serial=$Serial;night=$Night;narrow=[bool]$Narrow;phase=$Phase;transportPort=$TransportPort;serverCandidate='C3-3228';serverManifest='4bb42519252fbe5982ada6ddabb8bd148cf68ca283d4fc3ad36367adf1e6ab45';apkSha256=$main;testApkSha256=$test;passed=$pass;startedAt=$started.ToString('o');durationSeconds=[Math]::Round(((Get-Date)-$started).TotalSeconds,2);log=[IO.Path]::GetFileName($log);evidence=[IO.Path]::GetFileName($evidence)}
 $record | ConvertTo-Json -Compress | Add-Content (Join-Path $dir 'native-results.ndjson')
 $record | ConvertTo-Json -Compress | Write-Output
 if(-not $pass){Get-Content $log -Tail 34;throw 'Native acceptance failed; retain attempt log'}
}finally{
 if($Narrow){& $adb -s $Serial shell wm size reset; & $adb -s $Serial shell wm density reset;& $adb -s $Serial shell settings put system font_scale $oldFont}
 & $adb -s $Serial shell cmd uimode night no
}
