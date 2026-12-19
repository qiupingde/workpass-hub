# Toolchain locations come from parameters or the caller's environment; nothing machine-specific is
# hard-coded. The Task A status file is produced by the translation release process and is not committed.
param(
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [switch]$Final,
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$GradleUserHome = $env:GRADLE_USER_HOME,
    [string]$JavaTempDirectory,
    [string]$TaskAStatusPath
)
$ErrorActionPreference = 'Stop'
if (-not $JavaHome) { throw 'Pass -JavaHome or set JAVA_HOME to a JDK 21 install.' }
$repo = Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Fresh evidence directory required.' }
if ($JavaHome -and -not (Test-Path -LiteralPath $JavaHome -PathType Container)) { throw "JavaHome not found: $JavaHome. Pass -JavaHome or set JAVA_HOME." }
if ($Final) {
    if (-not $TaskAStatusPath) { $TaskAStatusPath = Join-Path $repo 'work/mobile-i18n/task-A-status.json' }
    if (-not (Test-Path -LiteralPath $TaskAStatusPath -PathType Leaf)) { throw "Final Android build requires the Task A catalog status file: $TaskAStatusPath. Generate it with the Task A release process or pass -TaskAStatusPath." }
    $catalog = Get-Content -LiteralPath $TaskAStatusPath -Raw | ConvertFrom-Json
    if ($catalog.catalog -ne 'READY') { throw 'Final Android build requires Task A catalog READY.' }
}
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
$out = (Resolve-Path -LiteralPath $OutputDirectory).Path
function Snapshot {
    $paths = @(
        Get-ChildItem -LiteralPath (Join-Path $repo 'mobile/android/app/src') -Recurse -File
        Get-ChildItem -LiteralPath (Join-Path $repo 'mobile/android/qa') -Recurse -File
        Get-ChildItem -LiteralPath (Join-Path $repo 'mobile/android') -File | Where-Object { $_.Name -ne 'local.properties' }
        Get-ChildItem -LiteralPath (Join-Path $repo 'mobile/android/app') -File
        Get-ChildItem -LiteralPath (Join-Path $repo 'mobile/android/gradle') -Recurse -File
    )
    @($paths | Sort-Object FullName -Unique | ForEach-Object {
        [ordered]@{path=$_.FullName.Substring($repo.Length+1).Replace('\','/');sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant()}
    })
}
$before = Snapshot
$before | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $out 'inputs-before.json') -Encoding utf8
$oldJava = $env:JAVA_HOME; $oldGradle = $env:GRADLE_USER_HOME; $oldOptions = $env:JAVA_TOOL_OPTIONS
if ($JavaHome) { $env:JAVA_HOME = $JavaHome }
if ($GradleUserHome) { $env:GRADLE_USER_HOME = $GradleUserHome }
if ($JavaTempDirectory) {
    New-Item -ItemType Directory -Force -Path $JavaTempDirectory | Out-Null
    $tmp = (Resolve-Path -LiteralPath $JavaTempDirectory).Path.Replace('\','/')
    $env:JAVA_TOOL_OPTIONS = "-Djava.io.tmpdir=$tmp -Djdk.net.unixdomain.tmpdir=$tmp"
}
# gradlew is not committed with the executable bit, so it is run through sh outside Windows.
# @() keeps a one-element launcher an array: a bare if-expression would unroll it to a string, and [0] would be '.'.
$gradlew = @(if ($env:OS -eq 'Windows_NT') { './gradlew.bat' } else { 'sh', './gradlew' })
$tasks = @('assembleDebug','assembleDebugAndroidTest')
if ($Final) { $tasks += @('assembleRelease','testDebugUnitTest','testReleaseUnitTest','lintDebug','lintRelease','--rerun-tasks') }
$started = [DateTimeOffset]::UtcNow.ToString('o')
Push-Location (Join-Path $repo 'mobile/android')
try {
    $launcher = $gradlew[0]; $launcherArgs = @($gradlew | Select-Object -Skip 1) + $tasks
    & $launcher @launcherArgs --console=plain --max-workers=4 *> (Join-Path $out 'android-build.txt')
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    $env:JAVA_HOME=$oldJava; $env:GRADLE_USER_HOME=$oldGradle; $env:JAVA_TOOL_OPTIONS=$oldOptions
}
$after = Snapshot
$after | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $out 'inputs-after.json') -Encoding utf8
$changes = @(Compare-Object ($before | ForEach-Object { $_.path+'='+$_.sha256 }) ($after | ForEach-Object { $_.path+'='+$_.sha256 }))
$outputs = Join-Path $repo 'mobile/android/app/build'
if ($code -eq 0) {
    Copy-Item -LiteralPath (Join-Path $outputs 'outputs/apk/debug/app-debug.apk') -Destination $out
    Copy-Item -LiteralPath (Join-Path $outputs 'outputs/apk/androidTest/debug/app-debug-androidTest.apk') -Destination $out
    if ($Final) { Copy-Item -LiteralPath (Join-Path $outputs 'outputs/apk/release/app-release-unsigned.apk') -Destination $out }
}
$summaries = @()
if ($Final) {
    foreach ($variant in @('Debug','Release')) {
        $xmlPath = Join-Path $outputs "test-results/test${variant}UnitTest"
        if (Test-Path -LiteralPath $xmlPath) {
            Copy-Item -LiteralPath $xmlPath -Destination (Join-Path $out "junit-$($variant.ToLower())") -Recurse
            $count=0; $failures=0; $errors=0; $skipped=0
            foreach ($file in Get-ChildItem -LiteralPath $xmlPath -Filter '*.xml') {
                [xml]$suite = Get-Content -LiteralPath $file.FullName -Raw
                $count += [int]$suite.testsuite.tests; $failures += [int]$suite.testsuite.failures
                $errors += [int]$suite.testsuite.errors; $skipped += [int]$suite.testsuite.skipped
            }
            $summaries += [ordered]@{variant=$variant;tests=$count;failures=$failures;errors=$errors;skipped=$skipped}
        }
        foreach ($extension in @('xml','html','txt')) {
            $lintPath = Join-Path $outputs "reports/lint-results-$($variant.ToLower()).$extension"
            if (Test-Path -LiteralPath $lintPath) { Copy-Item -LiteralPath $lintPath -Destination $out }
        }
    }
}
$result = [ordered]@{
    startedAt=$started; endedAt=[DateTimeOffset]::UtcNow.ToString('o');exitCode=$code
    scope=if($Final){'Final build gate; native and service acceptance still require matching APK hashes'}else{'Candidate compile only; not final eight-language acceptance'}
    finalBuild=[bool]$Final; tasks=$tasks; inputChanges=$changes; junit=$summaries
    apks=@(Get-ChildItem -LiteralPath $out -Filter '*.apk' | ForEach-Object { [ordered]@{name=$_.Name;bytes=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant()} })
}
$result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $out 'build-result.json') -Encoding utf8
$result | ConvertTo-Json -Depth 8
if ($code -ne 0 -or $changes.Count -ne 0) { throw 'Build failed or inputs changed during compilation; inspect preserved evidence.' }
if ($Final -and ($summaries.Count -ne 2 -or @($summaries | Where-Object { $_.tests -eq 0 -or $_.failures -gt 0 -or $_.errors -gt 0 -or $_.skipped -gt 0 }).Count -gt 0)) { throw 'Both JVM variants must contain passing tests with no failures or skips.' }
