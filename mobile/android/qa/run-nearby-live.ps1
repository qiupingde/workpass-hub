param(
    [Parameter(Mandatory=$true)][string]$Adb,
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9._:-]+$')][string]$Serial,
    [Parameter(Mandatory=$true)][string]$MainApk,
    [Parameter(Mandatory=$true)][string]$TestApk,
    [Parameter(Mandatory=$true)][string]$FixturePath,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [Parameter(Mandatory=$true)][ValidateRange(1024,65535)][int]$TargetPort
)
$ErrorActionPreference='Stop'
if(Test-Path -LiteralPath $OutputDirectory){throw 'Use a fresh evidence directory.'}
try {$fixture=Get-Content -LiteralPath $FixturePath -Raw|ConvertFrom-Json}
catch {throw 'Unable to read the dedicated private fixture.'}
if($fixture.nearby.syntheticDedicated -ne $true){throw 'A dedicated synthetic nearby fixture is required; do not reuse the canonical payroll employee.'}
New-Item -ItemType Directory -Path $OutputDirectory|Out-Null
$package='com.workpasshub.android.debug'
$foreground=@('android.permission.ACCESS_COARSE_LOCATION','android.permission.ACCESS_FINE_LOCATION')
$observed=$foreground+@('android.permission.CAMERA')
function Read-Adb([string[]]$Arguments){
    $value=(& $Adb -s $Serial @Arguments 2>&1|Out-String).Trim()
    if($LASTEXITCODE -ne 0){throw 'A read-only device snapshot command failed.'}
    return $value
}
function Permission-State {
    $dump=Read-Adb @('shell','dumpsys','package',$package)
    $permissions=[ordered]@{}
    foreach($name in $observed){
        $pattern='(?m)^\s*'+[regex]::Escape($name)+': granted=(true|false), flags=\[([^\]]*)\]'
        $match=[regex]::Match($dump,$pattern)
        if(-not $match.Success){throw 'Installed app runtime permission state unavailable.'}
        $flags=@($match.Groups[2].Value -split '\|'|ForEach-Object {$_.Trim()}|Where-Object {$_}|Sort-Object)
        $permissions[$name]=[ordered]@{granted=$match.Groups[1].Value -eq 'true';flags=$flags}
    }
    return $permissions
}
function Device-State {
    [ordered]@{
        permissions=Permission-State
        locationMode=Read-Adb @('shell','settings','get','secure','location_mode')
        providers=Read-Adb @('shell','settings','get','secure','location_providers_allowed')
        density=Read-Adb @('shell','wm','density')
        fontScale=Read-Adb @('shell','settings','get','system','font_scale')
        nightMode=Read-Adb @('shell','settings','get','secure','ui_night_mode')
        reverse=Read-Adb @('reverse','--list')
    }
}
$before=Device-State
$before|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $OutputDirectory 'device-before.json') -Encoding utf8
$result=[ordered]@{
    scope='Dedicated synthetic employee; actual native foreground location/discovery/selection only. No Continue, camera, face session/verification, attendance, payroll or leave writes.'
    startedAt=[DateTimeOffset]::UtcNow.ToString('o');endedAt=$null;passed=$false
    locationPolicy='Uses existing platform hardware evidence without injecting coordinates, replacing providers, or changing mock flags. Test fences must match the actual observed emulator evidence. No real-device/GPS/liveness claim.'
    deviceSettings='Only missing foreground location grants are temporarily granted; camera/location switch/providers/coordinates remain unchanged.'
    primaryError=$null;restorationError=$null;restored=$false
}
try {
    foreach($name in $foreground){
        if(-not $before.permissions[$name].granted){
            & $Adb -s $Serial shell pm grant $package $name|Out-Null
            if($LASTEXITCODE -ne 0){throw 'Unable to grant foreground location for the bounded synthetic test.'}
        }
    }
    & (Join-Path $PSScriptRoot 'run-language-live.ps1') -Adb $Adb -Serial $Serial -MainApk $MainApk -TestApk $TestApk -FixturePath $FixturePath -OutputDirectory (Join-Path $OutputDirectory 'live') -TargetPort $TargetPort -Scenario nearby|Out-Null
    $live=Get-Content -LiteralPath (Join-Path $OutputDirectory 'live/result.json') -Raw|ConvertFrom-Json
    if(-not $live.passed){throw 'Nearby native discovery checks did not pass.'}
    $result.mainSha256=$live.mainSha256
    $result.testSha256=$live.testSha256
} catch {$result.primaryError=$_.Exception.Message}
finally {
    $restoreErrors=[Collections.Generic.List[string]]::new()
    $current=$null
    try {$current=Permission-State}
    catch {$restoreErrors.Add('Unable to inspect permissions before restoration.')}
    # Revocation can stop instrumentation, so restore only after its bounded run ended.
    # A failure for one permission must not prevent restoring the other or saving evidence.
    foreach($name in @('android.permission.ACCESS_FINE_LOCATION','android.permission.ACCESS_COARSE_LOCATION')){
        try {
            if($null -eq $current -or $current[$name].granted -ne $before.permissions[$name].granted){
                $verb=if($before.permissions[$name].granted){'grant'}else{'revoke'}
                & $Adb -s $Serial shell pm $verb $package $name|Out-Null
                if($LASTEXITCODE -ne 0){throw 'Foreground permission restoration command failed.'}
            }
        } catch {$restoreErrors.Add("Unable to restore $name.")}
    }
    try {
        $after=Device-State
        $after|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $OutputDirectory 'device-after.json') -Encoding utf8
        $result.restored=($before|ConvertTo-Json -Depth 6 -Compress) -eq ($after|ConvertTo-Json -Depth 6 -Compress)
        if(-not $result.restored){$restoreErrors.Add('Device grants, permission flags or settings differ from the captured original state.')}
    } catch {$restoreErrors.Add('Unable to capture final device restoration evidence.')}
    if($restoreErrors.Count){$result.restorationError=$restoreErrors -join ' '}
    $result.endedAt=[DateTimeOffset]::UtcNow.ToString('o')
    $result.passed=$null -eq $result.primaryError -and $null -eq $result.restorationError -and $result.restored
    $result|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $OutputDirectory 'result.json') -Encoding utf8
}
$result|ConvertTo-Json -Depth 6
if(-not $result.passed){throw 'Nearby native acceptance failed; inspect the preserved result and restoration evidence.'}
