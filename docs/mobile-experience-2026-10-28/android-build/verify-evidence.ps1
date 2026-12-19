$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
. (Join-Path $root 'instrumentation-result.ps1')

function Read-Json([string]$relative) {
    Get-Content -LiteralPath (Join-Path $root $relative) -Raw | ConvertFrom-Json
}
function Assert-True([bool]$condition, [string]$message) {
    if (-not $condition) { throw $message }
}
function Input-Differences([string]$before, [string]$after) {
    $left = @(Read-Json $before | ForEach-Object { $_.path + '|' + $_.sha256 })
    $right = @(Read-Json $after | ForEach-Object { $_.path + '|' + $_.sha256 })
    @(Compare-Object $left $right)
}

$final = Read-Json 'final-manifest.json'
$candidate = Read-Json 'candidate-manifest.json'
$files = @($final.files) + @($candidate.files)
$publicTranscripts = @($files | Where-Object { $_.source -match '\.log$' })
Assert-True ($publicTranscripts.Count -eq 13) 'Expected 13 public test transcript documents'
Assert-True (@(Get-ChildItem -LiteralPath $root -File -Recurse -Filter '*.log').Count -eq 0) 'Public archive must not contain .log files'
foreach ($transcript in $publicTranscripts) {
    Assert-True ($transcript.path -match '\.txt$' -and $transcript.transformation -match 'bytes unchanged') 'Public transcript extension conversion must be explicit'
}
foreach ($file in $files) {
    $path = Join-Path $root $file.path
    Assert-True (Test-Path -LiteralPath $path -PathType Leaf) "Missing: $($file.path)"
    $sha = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLower()
    Assert-True ($sha -eq $file.sha256) "Hash mismatch: $($file.path)"
    Assert-True ($sha -eq $file.sourceSha256) "Original-copy mismatch: $($file.path)"
    Assert-True ((Get-Item -LiteralPath $path).Length -eq $file.bytes) "Size mismatch: $($file.path)"
}

$before = @(Read-Json 'final-r6/build-inputs-before-r6.json')
Assert-True ($before.Count -eq 192) 'Expected 192 captured r6 source inputs'
Assert-True ((Input-Differences 'final-r6/build-inputs-before-r6.json' 'final-r6/build-inputs-after-r6.json').Count -eq 0) 'r6 inputs changed'
$variants = @(foreach ($variant in @('debug', 'release')) {
    $tests = 0; $failures = 0; $errors = 0; $skipped = 0
    foreach ($xmlFile in Get-ChildItem -LiteralPath (Join-Path $root "final-r6/junit-$variant") -Filter '*.xml') {
        [xml]$xml = Get-Content -LiteralPath $xmlFile.FullName -Raw
        $tests += [int]$xml.testsuite.tests
        $failures += [int]$xml.testsuite.failures
        $errors += [int]$xml.testsuite.errors
        $skipped += [int]$xml.testsuite.skipped
    }
    Assert-True ($tests -eq 349 -and $failures -eq 0 -and $errors -eq 0 -and $skipped -eq 0) "$variant JUnit totals differ"
    [xml]$lint = Get-Content -LiteralPath (Join-Path $root "final-r6/r6-lint-$variant.xml") -Raw
    $lintErrors = @($lint.issues.issue | Where-Object { $_.severity -in @('Error', 'Fatal') }).Count
    $lintWarnings = @($lint.issues.issue | Where-Object { $_.severity -eq 'Warning' }).Count
    $newApi = @($lint.issues.issue | Where-Object { $_.id -eq 'NewApi' }).Count
    $expectedWarnings = if ($variant -eq 'debug') { 48 } else { 51 }
    Assert-True ($lintErrors -eq 0 -and $lintWarnings -eq $expectedWarnings -and $newApi -eq 0) "$variant lint totals differ"
    [ordered]@{ variant = $variant; tests = $tests; failures = $failures; errors = $errors; skipped = $skipped; lintErrors = $lintErrors; lintWarnings = $lintWarnings; newApi = $newApi }
})
$native = Read-Json 'final-r6/api26/theme-api26-result-r6.json'
foreach ($test in @(
    @('api26-appearance-settings-r6.txt', 'com.workpasshub.android.AppearanceSettingsTest'),
    @('api26-appearance-login-r6.txt', 'com.workpasshub.android.AppearanceLoginQaTest')
)) {
    $raw = Get-Content -LiteralPath (Join-Path $root "final-r6/api26/$($test[0])") -Raw
    Assert-True (Test-AndroidInstrumentationResult -Text $raw -Selector $test[1]) "Native test incomplete, skipped, or failed: $($test[1])"
}
Assert-True ($native.screenshots.Count -eq 9) 'Expected nine r6 screenshots'
foreach ($shot in $native.screenshots) {
    $sha = (Get-FileHash -LiteralPath (Join-Path $root "final-r6/api26/screenshots/$($shot.name)") -Algorithm SHA256).Hash.ToLower()
    Assert-True ($sha -eq $shot.sha256) "Screenshot mismatch: $($shot.name)"
}
$main = ($final.artifacts | Where-Object name -eq 'app-debug-r6.apk').sha256
Assert-True ($main -eq $native.mainSha) 'Native run main APK differs from r6'
Assert-True (($final.artifacts | Where-Object name -eq 'app-debug-androidTest-r6.apk').sha256 -eq $native.testSha) 'Native run test APK differs from r6'
foreach ($revision in @('r7', 'r8', 'r9')) {
    $refresh = Read-Json "test-refresh-$revision/native-build-$revision.json"
    Assert-True ($refresh.exitCode -eq 0 -and $refresh.mainBefore -eq $main -and $refresh.mainAfter -eq $main -and $refresh.inputChanges.Count -eq 0) "$revision changed main or failed"
    Assert-True ((Input-Differences "test-refresh-$revision/native-inputs-before-$revision.json" "test-refresh-$revision/native-inputs-after-$revision.json").Count -eq 0) "$revision native inputs changed during build"
    Assert-True (($final.artifacts | Where-Object name -eq "app-debug-androidTest-$revision.apk").sha256 -eq $refresh.testApkSha) "$revision APK metadata differs"
}
$r4 = @(Read-Json 'reused-r4/build-inputs-after-r4.json')
$reuse = @(foreach ($name in @('ThemeMode.kt', 'ThemePreferences.kt')) {
    $old = $r4 | Where-Object { $_.path -match ('[\\/]' + [regex]::Escape($name) + '$') }
    $current = $before | Where-Object { $_.path -match ('[\\/]' + [regex]::Escape($name) + '$') }
    Assert-True ($old.sha256 -eq $current.sha256 -and $current.sha256) "r4 reuse no longer justified: $name"
    [ordered]@{ file = $name; r4Sha256 = $old.sha256; r6Sha256 = $current.sha256 }
})
$proof = Read-Json 'reused-r4/process-restart-proof.json'
Assert-True ($proof.success -and $proof.beforePid -and -not $proof.afterStopPid -and $proof.afterPid -and $proof.beforePid -ne $proof.afterPid) 'Process observation does not show a new PID'
Assert-True ($proof.beforePrefs -eq $proof.afterPrefs -and $proof.afterPrefs.Contains('dark') -and $proof.restoredPreference.Contains('system')) 'Process observation preference differs'
$r5Changes = @(Input-Differences 'candidates/r5/build-inputs-before-r5.json' 'candidates/r5/build-inputs-after-r5.json')
Assert-True ($r5Changes.Count -eq 10) 'Expected five changed r5 files (old/new hash pairs)'

if (Test-Path -LiteralPath (Join-Path $root 'SHA256SUMS.txt')) {
    foreach ($line in Get-Content -LiteralPath (Join-Path $root 'SHA256SUMS.txt')) {
        Assert-True ($line -match '^([a-f0-9]{64})  (.+)$') 'Malformed digest entry'
        $expected = $Matches[1]; $relative = $Matches[2]
        $actual = (Get-FileHash -LiteralPath (Join-Path $root $relative) -Algorithm SHA256).Hash.ToLower()
        Assert-True ($actual -eq $expected) "Publication digest mismatch: $relative"
    }
}
[ordered]@{
    status = 'PASS'
    method = 'Re-parse archived evidence; does not rebuild or rerun tests'
    byteIdenticalCopies = $files.Count
    publicTranscriptExtensionConversions = $publicTranscripts.Count
    variants = $variants
    r6InputCount = $before.Count
    r6InputChanges = 0
    r6Api26NativeTests = 5
    r6OriginalScreenshots = $native.screenshots.Count
    r4LimitedPersistenceReuse = $reuse
    r5ChangedInputFiles = $r5Changes.Count / 2
    mainApkSha256 = $main
} | ConvertTo-Json -Depth 6
