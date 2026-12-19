param(
    [Parameter(Mandatory=$true)][string]$Adb,
    [Parameter(Mandatory=$true)][string]$Serial,
    [Parameter(Mandatory=$true)][string]$MainApk,
    [Parameter(Mandatory=$true)][string]$TestApk,
    [Parameter(Mandatory=$true)][string]$FixturePath,
    [string]$TargetsPath,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [Parameter(Mandatory=$true)][int]$TargetPort,
    [ValidateSet('languages','visual','leavePreview')][string]$Scenario='languages',
    [switch]$CompactOnly,
    [switch]$StandardOnly
)
$ErrorActionPreference='Stop'
if($CompactOnly -and $StandardOnly){throw 'Choose at most one layout-only switch.'}
if(Test-Path -LiteralPath $OutputDirectory){throw 'Fresh evidence directory required.'}
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
function DeviceState {
    [ordered]@{
        serial=$Serial
        size=(& $Adb -s $Serial shell wm size | Out-String).Trim()
        density=(& $Adb -s $Serial shell wm density | Out-String).Trim()
        fontScale=(& $Adb -s $Serial shell settings get system font_scale | Out-String).Trim()
        nightMode=(& $Adb -s $Serial shell settings get secure ui_night_mode | Out-String).Trim()
        reverse=(& $Adb -s $Serial reverse --list | Out-String).Trim()
    }
}
$before=DeviceState
$before | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory 'device-before.json') -Encoding utf8
if ($before.size -match 'Override size:\s*(\d+)x\d+') {$pixels=[int]$Matches[1]}
elseif ($before.size -match 'Physical size:\s*(\d+)x\d+') {$pixels=[int]$Matches[1]}
else {throw 'Unable to determine actual screen width.'}
$compactDensity=[int]($pixels*160/320)
$parameters=@{Adb=$Adb;Serial=$Serial;MainApk=$MainApk;TestApk=$TestApk;FixturePath=$FixturePath;TargetPort=$TargetPort;Scenario=$Scenario}
if ($TargetsPath) { $parameters.TargetsPath=$TargetsPath }
try {
    if (-not $CompactOnly) {
        & $Adb -s $Serial shell settings put system font_scale 1.0 | Out-Null
        Start-Sleep -Milliseconds 1200
        & (Join-Path $PSScriptRoot 'run-language-live.ps1') @parameters -ExpectedFontScale 1.0 -OutputDirectory (Join-Path $OutputDirectory 'standard') | Out-Null
        Write-Output 'Standard light/dark page matrix passed.'
    }
    if (-not $StandardOnly) {
        & $Adb -s $Serial shell wm density $compactDensity | Out-Null
        & $Adb -s $Serial shell settings put system font_scale 1.3 | Out-Null
        Start-Sleep -Milliseconds 1200
        & (Join-Path $PSScriptRoot 'run-language-live.ps1') @parameters -ExpectedWidthDp 320 -ExpectedFontScale 1.3 -OutputDirectory (Join-Path $OutputDirectory 'compact') | Out-Null
        Write-Output '320dp / font1.3 light/dark page matrix passed.'
    }
} finally {
    if($before.density -match 'Override density:\s*(\d+)'){& $Adb -s $Serial shell wm density $Matches[1] | Out-Null}
    else {& $Adb -s $Serial shell wm density reset | Out-Null}
    if($before.fontScale -eq 'null'){
        & $Adb -s $Serial shell settings delete system font_scale | Out-Null
        Start-Sleep -Milliseconds 800
        if((& $Adb -s $Serial shell settings get system font_scale | Out-String).Trim() -ne 'null'){& $Adb -s $Serial shell settings delete system font_scale | Out-Null}
    } else {& $Adb -s $Serial shell settings put system font_scale $before.fontScale | Out-Null}
    $after=DeviceState
    $after | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory 'device-after.json') -Encoding utf8
    $differences=@($before.Keys | Where-Object {$before[$_] -ne $after[$_]})
    [ordered]@{restored=$differences.Count -eq 0;differentFields=$differences} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory 'restoration.json') -Encoding utf8
    if($differences.Count){throw 'Device settings differ from captured values; see restoration evidence.'}
    Write-Output 'Device configuration restored exactly.'
}
