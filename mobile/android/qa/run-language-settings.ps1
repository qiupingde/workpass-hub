param(
    [Parameter(Mandatory = $true)][string]$Adb,
    [Parameter(Mandatory = $true)][string]$Serial,
    [Parameter(Mandatory = $true)][string]$MainApk,
    [Parameter(Mandatory = $true)][string]$TestApk,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Use a fresh output directory; preserve prior evidence.' }
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$startedAt = [DateTimeOffset]::UtcNow.ToString('o')
$mainHash = (Get-FileHash -LiteralPath $MainApk -Algorithm SHA256).Hash.ToLowerInvariant()
$testHash = (Get-FileHash -LiteralPath $TestApk -Algorithm SHA256).Hash.ToLowerInvariant()
function Get-InstalledHash([string]$Name) {
    $query = (& $Adb -s $Serial shell pm path $Name | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $query -notmatch '^package:(/data/app/[A-Za-z0-9/_+=.~-]+/base\.apk)$') { throw 'Unexpected installed APK path.' }
    $digest = (& $Adb -s $Serial shell sha256sum $Matches[1] | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $digest -notmatch '^([a-fA-F0-9]{64})\s') { throw 'Unable to hash installed APK.' }
    return $Matches[1].ToLowerInvariant()
}
$sdk = [int]((& $Adb -s $Serial shell getprop ro.build.version.sdk).Trim())
if ($sdk -lt 26) { throw 'The app requires API26 or newer.' }
foreach ($entry in @(@('main', $MainApk), @('tests', $TestApk))) {
    $output = (& $Adb -s $Serial install -r $entry[1] 2>&1 | ForEach-Object { "$_" }) -join "`n"
    $output | Set-Content -LiteralPath (Join-Path $OutputDirectory "install-$($entry[0]).txt") -Encoding utf8
    if ($LASTEXITCODE -ne 0 -or $output -notmatch '(?m)^Success\s*$') { throw "Install failed: $($entry[0])" }
}
if ((Get-InstalledHash 'com.workpasshub.android.debug') -ne $mainHash -or
    (Get-InstalledHash 'com.workpasshub.android.debug.test') -ne $testHash) {
    throw 'Installed APKs differ from the requested candidate.'
}
$classes = @('com.workpasshub.android.AppearanceSettingsTest', 'com.workpasshub.android.AppLanguageSettingsTest', 'com.workpasshub.android.LocalizedErrorContentTest', 'com.workpasshub.android.FaceSitePickerTest', 'com.workpasshub.android.PayrollReadabilityTest', 'com.workpasshub.android.PayrollCalendarLocaleTest', 'com.workpasshub.android.NavigationReadabilityTest')
if ($sdk -ge 33) { $classes += 'com.workpasshub.android.PlatformLanguageSettingsTest' }
$results = @(foreach ($class in $classes) {
    $raw = (& $Adb -s $Serial shell am instrument -w -r -e class $class com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner 2>&1 | ForEach-Object { "$_" }) -join "`n"
    $exitCode = $LASTEXITCODE
    $file = "$($class.Split('.')[-1]).txt"
    $raw | Set-Content -LiteralPath (Join-Path $OutputDirectory $file) -Encoding utf8
    $passed = $exitCode -eq 0 -and (Test-AndroidInstrumentationResult -Text $raw -Selector $class)
    [ordered]@{ class = $class; passed = $passed; rawOutput = $file; exitCode=$exitCode }
})
$result = [ordered]@{
    scope = 'Native appearance/language settings, lifecycle continuity, error disclosure, nearby-site selection, payroll readability and eight-language navigation layout; not translated business-page acceptance'
    serial = $Serial
    sdk = $sdk
    startedAt = $startedAt
    endedAt = [DateTimeOffset]::UtcNow.ToString('o')
    mainSha256 = $mainHash
    testSha256 = $testHash
    installedHashesVerified = $true
    runnerSha256 = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant()
    classes = $results
    passed = @($results | Where-Object { -not $_.passed }).Count -eq 0
}
$result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'result.json') -Encoding utf8
$result | ConvertTo-Json -Depth 6
if (-not $result.passed) { throw 'Native language settings checks failed; inspect preserved runner output.' }
