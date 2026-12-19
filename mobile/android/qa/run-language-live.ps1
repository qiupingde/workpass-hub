param(
    [Parameter(Mandatory = $true)][string]$Adb,
    [Parameter(Mandatory = $true)][string]$Serial,
    [Parameter(Mandatory = $true)][string]$MainApk,
    [Parameter(Mandatory = $true)][string]$TestApk,
    [Parameter(Mandatory = $true)][string]$FixturePath,
    [string]$TargetsPath,
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [Parameter(Mandatory = $true)][ValidateRange(1024, 65535)][int]$TargetPort,
    [string]$ExpectedVersion = '0.16.0',
    [ValidateSet('languages', 'visual', 'densePages', 'nearby', 'leavePreview')][string]$Scenario = 'languages',
    [Nullable[int]]$ExpectedWidthDp,
    [Nullable[float]]$ExpectedFontScale
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Use a fresh output directory; preserve prior evidence.' }
try { $fixture = Get-Content -LiteralPath $FixturePath -Raw | ConvertFrom-Json }
catch { throw 'The private fixture could not be read or parsed; sensitive details omitted.' }
foreach ($required in @($fixture.companyId, $fixture.companyName, $fixture.normal.employeeNumber, $fixture.normal.password)) {
    if ([string]::IsNullOrWhiteSpace($required)) { throw 'The private fixture needs a company and an activated normal employee.' }
}
if ($Scenario -eq 'languages') {
    # Validate fixed identity/records before any installation, reverse change or authentication.
    try {
        if ($fixture.normal.personId -isnot [string] -or [string]::IsNullOrWhiteSpace($fixture.normal.personId) -or
            [string]::IsNullOrWhiteSpace($TargetsPath)) { throw 'Single-session matrix requires explicit private identity and targets.' }
        $languageTargets = Get-Content -LiteralPath $TargetsPath -Raw | ConvertFrom-Json
        foreach ($field in @('companyId','personId','payrollId','payrollMonth','leavePolicyId')) {
            if ($languageTargets.$field -isnot [string] -or [string]::IsNullOrWhiteSpace($languageTargets.$field)) { throw 'Private matrix target field missing.' }
        }
        if ($languageTargets.companyId -cne $fixture.companyId -or $languageTargets.personId -cne $fixture.normal.personId) {
            throw 'Private matrix targets do not match the activated employee.'
        }
    } catch { throw 'Single-session matrix requires matching explicit private person, payroll and leave-policy targets; values omitted.' }
}
if ($Scenario -eq 'nearby') {
    # D supplies a dedicated synthetic person with active face/recognition and these two sites.
    # Actual hardware location is read by the app; this runner never injects a fix or mock flag.
    $nearby = $fixture.nearby
    $siteIds = @($nearby.siteIds)
    $maxAccuracy = 0.0
    $maxAge = 0L
    $numeric = [Globalization.CultureInfo]::InvariantCulture
    if ([string]::IsNullOrWhiteSpace($fixture.normal.personId) -or $null -eq $nearby -or
        $siteIds.Count -ne 2 -or @($siteIds | Where-Object { [string]::IsNullOrWhiteSpace($_) }).Count -ne 0 -or
        $siteIds[0] -ceq $siteIds[1] -or $nearby.recommendedSiteId -cne $siteIds[0] -or
        $nearby.expectedMode -cne 'selected' -or $nearby.expectedMockReported -isnot [bool] -or $nearby.expectedMockReported -ne $false -or
        -not [double]::TryParse([string]$nearby.maxAccuracyMeters, [Globalization.NumberStyles]::Float, $numeric, [ref]$maxAccuracy) -or
        -not [long]::TryParse([string]$nearby.maxAgeMillis, [Globalization.NumberStyles]::Integer, $numeric, [ref]$maxAge) -or
        [double]::IsNaN($maxAccuracy) -or [double]::IsInfinity($maxAccuracy) -or $maxAccuracy -le 0 -or $maxAccuracy -gt 20 -or
        $maxAge -le 0 -or $maxAge -gt 30000) {
        throw 'Nearby acceptance requires a dedicated normal.personId and a valid private nearby two-site selected/nonmock fixture with bounded accuracy and age.'
    }
}
if ($Scenario -eq 'leavePreview') {
    # Validate private preview-only inputs before installing or changing ADB reverse.
    # Keep all values and nested parser/conversion details out of public errors.
    try {
        function Test-LeavePreviewString($value) { return $value -is [string] -and -not [string]::IsNullOrWhiteSpace($value) }
        function Test-LeavePreviewPositiveInt($value) {
            return ($value -is [int] -or $value -is [long]) -and $value -gt 0 -and $value -le [int]::MaxValue
        }
        function Assert-LeavePreviewObject($value, [string[]]$required, [string[]]$allowed) {
            if ($value -isnot [pscustomobject]) { throw 'Expected preview fixture object.' }
            $names = @($value.PSObject.Properties.Name)
            foreach ($field in $required) { if ($names -cnotcontains $field) { throw 'Required preview fixture field missing.' } }
            foreach ($field in $names) { if ($allowed -cnotcontains $field) { throw 'Unknown preview fixture field.' } }
        }
        foreach ($value in @($fixture.companyId, $fixture.companyName, $fixture.normal.employeeNumber, $fixture.normal.password, $fixture.normal.personId)) {
            if (-not (Test-LeavePreviewString $value)) { throw 'Dedicated activated employee fixture fields must be strings.' }
        }
        Assert-LeavePreviewObject $fixture.leavePreview @('cases') @('cases')
        if ($fixture.leavePreview.cases -isnot [array] -or $fixture.leavePreview.cases.Count -ne 2) { throw 'Exactly two preview cases required.' }
        $leavePreviewCases = @($fixture.leavePreview.cases)
        $caseFields = @('policyId', 'policyName', 'unit', 'startOn', 'endOn', 'expectedWorkflowId', 'expectedWorkflowRevision', 'expectedRouteIndex', 'expectedRouteName', 'expectedFallback', 'expectedMode', 'expectedDurationMinutes', 'expectedStages')
        $previewPrivateIds = [Collections.Generic.List[string]]::new()
        foreach ($previewCase in $leavePreviewCases) {
            Assert-LeavePreviewObject $previewCase $caseFields ($caseFields + @('halfDay', 'startTime', 'endTime'))
            foreach ($field in @('policyId', 'policyName', 'expectedWorkflowId', 'expectedRouteName')) {
                if (-not (Test-LeavePreviewString $previewCase.$field)) { throw 'Preview identity and label fields must be nonblank strings.' }
            }
            foreach ($field in @('expectedWorkflowRevision', 'expectedRouteIndex', 'expectedDurationMinutes')) {
                if (-not (Test-LeavePreviewPositiveInt $previewCase.$field)) { throw 'Preview numeric expectations must be positive integers.' }
            }
            if ($previewCase.unit -isnot [string] -or $previewCase.unit -cnotin @('day', 'half_day', 'hours') -or
                $previewCase.expectedMode -isnot [string] -or $previewCase.expectedMode -cnotin @('all', 'any') -or
                $previewCase.expectedFallback -isnot [bool]) { throw 'Preview unit, mode or fallback type invalid.' }
            $startDate = [datetime]::MinValue
            $endDate = [datetime]::MinValue
            $dateCulture = [Globalization.CultureInfo]::InvariantCulture
            if ($previewCase.startOn -isnot [string] -or $previewCase.endOn -isnot [string] -or
                -not [datetime]::TryParseExact($previewCase.startOn, 'yyyy-MM-dd', $dateCulture, [Globalization.DateTimeStyles]::None, [ref]$startDate) -or
                -not [datetime]::TryParseExact($previewCase.endOn, 'yyyy-MM-dd', $dateCulture, [Globalization.DateTimeStyles]::None, [ref]$endDate) -or
                $startDate.Year -lt 2000 -or $startDate.Year -gt 2199 -or $endDate.Year -ne $startDate.Year -or
                $endDate -lt $startDate -or ($endDate - $startDate).Days + 1 -gt 31 -or
                ($previewCase.unit -cne 'day' -and $startDate -ne $endDate)) { throw 'Preview dates must be valid, ordered, same-year dates with at most 31 inclusive days; non-day units require one date.' }
            $present = @($previewCase.PSObject.Properties.Name)
            if (($previewCase.unit -ceq 'half_day' -or $present -ccontains 'halfDay') -and
                ($previewCase.halfDay -isnot [string] -or $previewCase.halfDay -cnotin @('am', 'pm'))) { throw 'Half-day selection invalid.' }
            if (($previewCase.unit -ceq 'hours' -or $present -ccontains 'startTime') -and
                ($previewCase.startTime -isnot [string] -or $previewCase.startTime -cnotmatch '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$')) { throw 'Preview start time invalid.' }
            if (($previewCase.unit -ceq 'hours' -or $present -ccontains 'endTime') -and
                ($previewCase.endTime -isnot [string] -or $previewCase.endTime -cnotmatch '^(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)$')) { throw 'Preview end time invalid.' }
            if ($previewCase.unit -ceq 'hours' -and [string]::CompareOrdinal($previewCase.endTime, $previewCase.startTime) -le 0) { throw 'Preview end time must follow start time.' }
            if ($previewCase.expectedStages -isnot [array] -or $previewCase.expectedStages.Count -lt 1 -or $previewCase.expectedStages.Count -gt 10) { throw 'Preview stages must contain one to ten ordered entries.' }
            $stageNames = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
            for ($stageIndex = 0; $stageIndex -lt $previewCase.expectedStages.Count; $stageIndex++) {
                $stage = $previewCase.expectedStages[$stageIndex]
                $stageFields = @('index', 'name', 'mode', 'approverUserIds')
                Assert-LeavePreviewObject $stage $stageFields $stageFields
                if (-not (Test-LeavePreviewPositiveInt $stage.index) -or $stage.index -ne $stageIndex + 1 -or
                    -not (Test-LeavePreviewString $stage.name) -or -not $stageNames.Add($stage.name) -or
                    $stage.mode -isnot [string] -or $stage.mode -cnotin @('all', 'any') -or
                    $stage.approverUserIds -isnot [array] -or $stage.approverUserIds.Count -lt 1) { throw 'Preview stage shape, order, unique name or mode invalid.' }
                $approvers = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
                foreach ($approverId in $stage.approverUserIds) {
                    if (-not (Test-LeavePreviewString $approverId) -or -not $approvers.Add($approverId)) { throw 'Preview approver identities must be unique nonblank strings.' }
                    $previewPrivateIds.Add($approverId)
                }
            }
            $previewPrivateIds.Add($previewCase.policyId)
            $previewPrivateIds.Add($previewCase.expectedWorkflowId)
        }
        if (@($leavePreviewCases | Where-Object { $_.expectedFallback -eq $true }).Count -ne 1 -or
            @($leavePreviewCases | Where-Object { $_.expectedFallback -eq $false }).Count -ne 1) { throw 'Preview needs one matched route and one fallback route.' }
        $leavePreviewCasesJson = ConvertTo-Json -InputObject $leavePreviewCases -Depth 12 -Compress
    } catch {
        throw 'Leave-preview private fixture is invalid. Follow task-B-leave-preview-fixture-schema.json; private values and parser details omitted.'
    }
}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$package = 'com.workpasshub.android.debug'
$method = switch ($Scenario) { 'visual' { 'liveEnglishChineseVisualPages' }; 'densePages' { 'liveDensePayrollAndLeaveDisclosures' }; 'nearby' { 'liveNearbySiteDiscoveryReadOnly' }; 'leavePreview' { 'liveLeaveWorkflowPreviewReadOnly' }; default { 'liveEightLanguageEmployeePages' } }
$selector = 'com.workpasshub.android.LiveTenantLoginQaTest#' + $method
$attempt = (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + $Scenario
function Quote-Android([string]$value) { return "'" + $value.Replace("'", "'\''") + "'" }
function Get-InstalledHash([string]$name) {
    $apkPath = ((& $Adb -s $Serial shell pm path $name | Select-Object -First 1) -replace '^package:', '').Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Installed APK path query failed.' }
    if ($apkPath -notmatch '^/data/app/[A-Za-z0-9/_+=.~-]+/base\.apk$') { throw 'Unexpected installed APK path.' }
    $hashOutput = (& $Adb -s $Serial shell ('sha256sum ' + (Quote-Android $apkPath)) | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Installed APK hash query failed.' }
    if ($hashOutput -notmatch '^([a-fA-F0-9]{64})\s') { throw 'Installed APK hash unavailable.' }
    return $Matches[1].ToLowerInvariant()
}
$runErrors = [Collections.Generic.List[object]]::new()
$restoreErrors = [Collections.Generic.List[object]]::new()
function Add-SafeRunError([string]$at, [string]$type, [Nullable[int]]$code = $null) {
    # Stage/type identify the original failure without serializing native commands or values.
    $runErrors.Add([ordered]@{ stage = $at; type = $type; exitCode = $code })
}
# Only the opt-in languages matrix uses these bounded process/phase helpers. No private
# fixture arguments are sent to restart or cleanup, and process evidence contains PIDs only.
function New-LanguageMatrixAdbProcess([string[]]$Arguments) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = (Get-Command -Name $Adb -ErrorAction Stop).Source
    $info.UseShellExecute = $false; $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true
    foreach ($argument in (@('-s', $Serial) + $Arguments)) { $info.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::new(); $process.StartInfo = $info
    if (-not $process.Start()) { $process.Dispose(); throw 'Unable to start matrix ADB helper.' }
    return $process
}
function Invoke-LanguageMatrixCommand([string[]]$Arguments, [int]$TimeoutMilliseconds = 15000) {
    $process = New-LanguageMatrixAdbProcess $Arguments
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync(); $stderr = $process.StandardError.ReadToEndAsync()
        $timedOut = -not $process.WaitForExit($TimeoutMilliseconds)
        if ($timedOut) { $process.Kill($true); $process.WaitForExit() }
        return [ordered]@{ exitCode = $process.ExitCode; timedOut = $timedOut; stdout = $stdout.GetAwaiter().GetResult(); stderr = $stderr.GetAwaiter().GetResult() }
    } finally { $process.Dispose() }
}
function Get-LanguageMatrixProcessSnapshot {
    $query = Invoke-LanguageMatrixCommand @('shell', 'pidof', $package) 10000
    $value = $query.stdout.Trim()
    $valid = -not $query.timedOut -and $query.stderr.Trim().Length -eq 0 -and (
        ($query.exitCode -eq 0 -and $value -match '^[1-9][0-9]*(?:\s+[1-9][0-9]*)*$') -or
        ($query.exitCode -eq 1 -and $value.Length -eq 0))
    return [ordered]@{ at = [DateTimeOffset]::UtcNow.ToString('o'); exitCode = $query.exitCode; timedOut = $query.timedOut; valid = $valid
        processIds = @(if ($valid -and $value.Length -gt 0) { $value -split '\s+' | ForEach-Object { [int]$_ } }) }
}
function Protect-LanguageMatrixLog([string]$Text) {
    foreach ($privateValue in @($fixture.normal.password, $fixture.companyId, $fixture.companyName, $fixture.companyCode,
        $fixture.normal.employeeNumber, $fixture.normal.personId, $targets.payrollId, $targets.leavePolicyId)) {
        if (-not [string]::IsNullOrWhiteSpace([string]$privateValue)) { $Text = $Text.Replace([string]$privateValue, '[PRIVATE]') }
    }
    return $Text
}
function Invoke-LanguageMatrixPhase([ValidateSet('languagesRestart', 'languagesCleanup')][string]$Phase) {
    $phaseMethod = if ($Phase -eq 'languagesRestart') { 'verifyLanguageMatrixSessionRestart' } else { 'cleanupLanguageMatrixSession' }
    $phaseSelector = 'com.workpasshub.android.LiveTenantLoginQaTest#' + $phaseMethod
    $phaseArguments = [ordered]@{ class = $phaseSelector; phase = $Phase; attempt = $attempt; expectedVersion = $ExpectedVersion; singleSessionMatrix = 'true' }
    $phaseParts = [Collections.Generic.List[string]]::new()
    foreach ($part in @('am', 'instrument', '-w', '-r')) { $phaseParts.Add($part) }
    foreach ($key in $phaseArguments.Keys) { $phaseParts.Add('-e'); $phaseParts.Add((Quote-Android $key)); $phaseParts.Add((Quote-Android $phaseArguments[$key])) }
    $phaseParts.Add('com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner')
    $samples = [Collections.Generic.List[object]]::new()
    $phaseResult = [ordered]@{ phase = $Phase; selector = $phaseSelector; exitCode = $null; timedOut = $false
        instrumentationPassed = $false; hostErrorType = $null; abortStop = $null; observedProcessIds = @(); processQueriesPassed = $false }
    $process = $null; $stdout = $null; $stderr = $null
    try {
        $process = New-LanguageMatrixAdbProcess @('shell', ($phaseParts -join ' '))
        $stdout = $process.StandardOutput.ReadToEndAsync(); $stderr = $process.StandardError.ReadToEndAsync()
        $watch = [Diagnostics.Stopwatch]::StartNew()
        while (-not $process.HasExited) {
            $samples.Add((Get-LanguageMatrixProcessSnapshot))
            if ($watch.Elapsed.TotalSeconds -gt 240) { $phaseResult.timedOut = $true; break }
            [void]$process.WaitForExit(250)
        }
        if ($phaseResult.timedOut) {
            $abort = Invoke-LanguageMatrixCommand @('shell', 'am', 'force-stop', $package)
            $phaseResult.abortStop = [ordered]@{ exitCode = $abort.exitCode; timedOut = $abort.timedOut; passed = -not $abort.timedOut -and $abort.exitCode -eq 0 }
            $process.Kill($true); $process.WaitForExit()
        }
        $phaseResult.exitCode = $process.ExitCode
    } catch { $phaseResult.hostErrorType = $_.Exception.GetType().Name }
    finally {
        if ($null -ne $process) {
            if (-not $process.HasExited) {
                try {
                    $abort = Invoke-LanguageMatrixCommand @('shell', 'am', 'force-stop', $package)
                    $phaseResult.abortStop = [ordered]@{ exitCode = $abort.exitCode; timedOut = $abort.timedOut; passed = -not $abort.timedOut -and $abort.exitCode -eq 0 }
                } catch { $phaseResult.hostErrorType = $_.Exception.GetType().Name }
                $process.Kill($true); $process.WaitForExit()
            }
            $process.Dispose()
        }
    }
    $phaseRaw = $(if ($null -ne $stdout) { $stdout.GetAwaiter().GetResult() } else { '' }) + "`n" +
        $(if ($null -ne $stderr) { $stderr.GetAwaiter().GetResult() } else { '' })
    # Always parse the original output; redaction can replace short numeric fixture values.
    $phaseResult.instrumentationPassed = $phaseResult.exitCode -eq 0 -and -not $phaseResult.timedOut -and
        $null -eq $phaseResult.hostErrorType -and (Test-AndroidInstrumentationResult -Text $phaseRaw -Selector $phaseSelector)
    $phaseResult.observedProcessIds = @($samples | Where-Object { $_.valid } | ForEach-Object { $_.processIds } | Sort-Object -Unique)
    $phaseResult.processQueriesPassed = $samples.Count -gt 0 -and @($samples | Where-Object { -not $_.valid }).Count -eq 0
    $phaseResult.instrumentationPassed = $phaseResult.instrumentationPassed -and $phaseResult.processQueriesPassed
    [IO.File]::WriteAllText((Join-Path $OutputDirectory "$Phase-instrumentation.txt"), (Protect-LanguageMatrixLog $phaseRaw), [Text.UTF8Encoding]::new($false))
    ConvertTo-Json -InputObject @($samples.ToArray()) -Depth 5 | Set-Content -LiteralPath (Join-Path $OutputDirectory "$Phase-processes.json") -Encoding utf8
    return $phaseResult
}
function Read-LanguageMatrixProof([string]$Suffix) {
    $name = "qa-tenant-$attempt-session-$Suffix.json"
    $pulled = Invoke-LanguageMatrixCommand @('pull', ('/sdcard/Android/data/' + $package + '/files/' + $name), (Join-Path $OutputDirectory $name)) 30000
    if ($pulled.timedOut -or $pulled.exitCode -ne 0) { throw 'Matrix phase proof pull failed.' }
    try { $proof = Get-Content -LiteralPath (Join-Path $OutputDirectory $name) -Raw | ConvertFrom-Json }
    catch { throw 'Matrix phase proof JSON invalid; content omitted.' }
    return $proof
}
function Assert-LanguageMatrixProofFields($Proof, [string[]]$Fields, [string[]]$Booleans, [string]$Phase) {
    if ($Proof -isnot [pscustomobject]) { throw 'Matrix phase proof must be an object.' }
    $names = @($Proof.PSObject.Properties.Name)
    if ($names.Count -ne $Fields.Count) { throw 'Matrix phase proof fields differ from the contract.' }
    foreach ($field in $Fields) { if ($names -cnotcontains $field) { throw 'Matrix phase proof field missing.' } }
    if ($Proof.phase -isnot [string] -or $Proof.attempt -isnot [string] -or
        $Proof.phase -cne $Phase -or $Proof.attempt -cne $attempt) { throw 'Matrix phase proof does not belong to this attempt.' }
    foreach ($field in $Booleans) { if ($Proof.$field -isnot [bool]) { throw 'Matrix phase proof boolean invalid.' } }
    if ($Proof.passed -ne $true) { throw 'Native matrix phase proof failed.' }
}
$stage = 'install-requested-apks'
$reverseBefore = $null
$reverseAfter = $null
$reverseCaptured = $false
$reverseMutationAttempted = $false
$oldTarget = $null
$matrixPrimaryStarted = $false
$matrix = [ordered]@{ enabled = $Scenario -eq 'languages'; normalLaunch = $null; forceStop = $null
    restart = $null; restartProofPassed = $false; hostProcessEvidencePassed = $false; restartImagesPassed = $false
    cleanup = $null; cleanupProofPassed = $false; cleanupError = $null; passed = $false }
$restoration = [ordered]@{
    before = $null; after = $null; beforeCaptured = $false; mutationAttempted = $false
    status = 'not-needed'; restored = $null; commandExitCode = $null; listExitCode = $null; errors = @()
}
$result = [ordered]@{
    scope = switch ($Scenario) { 'visual' { 'English/Chinese light/dark visual candidate with real employee/company sign-in and read-only home/attendance/leave/payroll/profile; no business writes; not final eight-language acceptance' }; 'densePages' { 'Same existing payroll record and leave balance read-only in light/dark; target identities omitted; no business writes' }; 'nearby' { 'Dedicated synthetic employee real sign-in, native nearby clock-in entry, actual foreground location and service discovery, nearest/radio selection, native Back/sign-out; no Continue, face session, camera, verify or business submission; identities omitted' }; 'leavePreview' { 'Eight app languages crossed with light/dark: dedicated employee real sign-in and native leave workflow preview for one matched route and one fallback route; reasons blank, private snapshots in memory, no submit or business writes; identities omitted' }; default { 'Eight app languages crossed with light/dark after one owned employee sign-in per layout; native language settings, read-only pages and service errors, host force-stop, new-process Tamil/session restoration and owned-session cleanup; no business writes' } }
    themes = if ($Scenario -eq 'nearby') { @('current-app-theme') } else { @('light', 'dark') }
    scenario = $Scenario
    languages = switch ($Scenario) { 'visual' { @('en','zh') }; 'densePages' { @('current-app-language') }; 'nearby' { @('current-app-language') }; default { @('en','zh','bn','ms','th','hi','my','ta') } }
    serial = $Serial; sdk = $null; selector = $selector; attempt = $attempt
    startedAt = [DateTimeOffset]::UtcNow.ToString('o'); endedAt = $null
    mainSha256 = $null; testSha256 = $null; runnerSha256 = $null
    source = "real-local-$TargetPort-service"; credentials = 'omitted'; passed = $false
    instrumentationPassed = $false; instrumentationExitCode = $null
    evidenceValidation = $null; primaryError = $null; executionErrors = @(); restorationError = $null
    reverseRestoration = $restoration; evidence = @()
}
if ($Scenario -eq 'languages') { $result.singleSessionMatrix = $matrix }
# A fresh attempt starts with a failing manifest. No command error can leave a prior pass behind.
$result | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'result.json') -Encoding utf8
try {
foreach ($entry in @(@('main', $MainApk), @('tests', $TestApk))) {
    $output = (& $Adb -s $Serial install -r $entry[1] 2>&1 | Out-String)
    $output | Set-Content -LiteralPath (Join-Path $OutputDirectory "install-$($entry[0]).txt") -Encoding utf8
    if ($LASTEXITCODE -ne 0 -or $output -notmatch '(?m)^Success\s*$') { throw "Install failed: $($entry[0])" }
}
$mainHash = (Get-FileHash -LiteralPath $MainApk).Hash.ToLowerInvariant()
$testHash = (Get-FileHash -LiteralPath $TestApk).Hash.ToLowerInvariant()
$result.mainSha256 = $mainHash
$result.testSha256 = $testHash
$result.runnerSha256 = (Get-FileHash -LiteralPath $PSCommandPath).Hash.ToLowerInvariant()
$stage = 'verify-installed-apk-hashes'
if ((Get-InstalledHash $package) -ne $mainHash -or (Get-InstalledHash ($package + '.test')) -ne $testHash) {
    throw 'Installed APKs differ from the requested candidate.'
}
$stage = 'capture-original-adb-reverse'
$reverseBefore = (& $Adb -s $Serial reverse --list | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Unable to capture original ADB reverse.' }
$reverseCaptured = $true
$oldTarget = if ($reverseBefore -match '(?m)^\S+\s+tcp:3108\s+(tcp:\d+)\s*$') { $Matches[1] } else { $null }
$reverseBefore | Set-Content -LiteralPath (Join-Path $OutputDirectory 'reverse-before.txt') -Encoding utf8
$stage = 'set-attempt-adb-reverse'
$reverseMutationAttempted = $true
& $Adb -s $Serial reverse tcp:3108 "tcp:$TargetPort" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'ADB reverse failed.' }
$stage = 'prepare-private-instrumentation-arguments'
$values = [ordered]@{
    class = $selector; phase = $Scenario; attempt = $attempt; expectedVersion = $ExpectedVersion
    companyId = $fixture.companyId; companyName = $fixture.companyName; companyCode = $fixture.companyCode
    employeeNumber = $fixture.normal.employeeNumber; password = $fixture.normal.password
}
if ($Scenario -eq 'languages') { $values.singleSessionMatrix = 'true'; $values.personId = [string]$fixture.normal.personId }
if ($Scenario -eq 'nearby') {
    $values.personId = [string]$fixture.normal.personId
    $values.nearbySiteA = [string]$siteIds[0]
    $values.nearbySiteB = [string]$siteIds[1]
    $values.nearbyRecommendedSiteId = [string]$nearby.recommendedSiteId
    $values.nearbyMode = [string]$nearby.expectedMode
    $values.nearbyExpectedMockReported = $nearby.expectedMockReported.ToString().ToLowerInvariant()
    $values.nearbyMaxAccuracyMeters = $maxAccuracy.ToString($numeric)
    $values.nearbyMaxAgeMillis = $maxAge.ToString($numeric)
}
if ($Scenario -eq 'leavePreview') {
    $values.personId = [string]$fixture.normal.personId
    $values.leavePreviewCases = $leavePreviewCasesJson
}
if ($TargetsPath -and $Scenario -notin @('nearby', 'leavePreview')) {
    $targets = Get-Content -LiteralPath $TargetsPath -Raw | ConvertFrom-Json
    if ($targets.companyId -ne $fixture.companyId -or $targets.personId -ne $fixture.normal.personId) { throw 'Read-only targets do not match this fixture identity.' }
    foreach ($field in @('payrollMonth','payrollId','leavePolicyId')) {
        if (-not [string]::IsNullOrWhiteSpace($targets.$field)) { $values[$field] = [string]$targets.$field }
    }
}
if ($Scenario -eq 'densePages' -and (-not $values.payrollMonth -or -not $values.payrollId)) { throw 'Dense-page acceptance requires explicit private targets.' }
if ($null -ne $ExpectedWidthDp) { $values.expectedWidthDp = [string]$ExpectedWidthDp }
if ($null -ne $ExpectedFontScale) { $values.expectedFontScale = $ExpectedFontScale.ToString([Globalization.CultureInfo]::InvariantCulture) }
$parts = [Collections.Generic.List[string]]::new()
$parts.Add('am'); $parts.Add('instrument'); $parts.Add('-w'); $parts.Add('-r')
foreach ($key in $values.Keys) { $parts.Add('-e'); $parts.Add((Quote-Android $key)); $parts.Add((Quote-Android ([string]$values[$key]))) }
$parts.Add('com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner')
$stage = 'run-selected-instrumentation'
# Never print the command or credential values; only publish redacted runner output.
if ($Scenario -eq 'languages') { $matrixPrimaryStarted = $true }
$raw = (& $Adb -s $Serial shell ($parts -join ' ') 2>&1 | Out-String)
$exitCode = $LASTEXITCODE
# Parse original captured status lines before redaction can replace a short numeric private ID.
$passed = $exitCode -eq 0 -and (Test-AndroidInstrumentationResult -Text $raw -Selector $selector)
$result.instrumentationExitCode = $exitCode
$result.instrumentationPassed = $passed
if (-not $passed) { Add-SafeRunError 'strict-instrumentation-result' 'InstrumentationFailure' $exitCode }
if ($Scenario -eq 'leavePreview') { $raw = $raw.Replace($leavePreviewCasesJson, '[PRIVATE-LEAVE-PREVIEW]') }
$raw = $raw.Replace([string]$fixture.normal.password, '[REDACTED]')
if ($Scenario -eq 'nearby') {
    foreach ($privateValue in @($fixture.companyId, $fixture.normal.personId, $fixture.normal.employeeNumber) + $siteIds) {
        if (-not [string]::IsNullOrWhiteSpace($privateValue)) { $raw = $raw.Replace([string]$privateValue, '[PRIVATE]') }
    }
}
if ($Scenario -eq 'leavePreview') {
    foreach ($privateValue in @($fixture.companyId, $fixture.normal.personId, $fixture.normal.employeeNumber) + $previewPrivateIds.ToArray()) {
        if (-not [string]::IsNullOrWhiteSpace($privateValue)) { $raw = $raw.Replace([string]$privateValue, '[PRIVATE]') }
    }
}
[IO.File]::WriteAllText((Join-Path (Resolve-Path $OutputDirectory).Path 'instrumentation.txt'), $raw)
$stage = 'list-attempt-evidence'
$remote = '/sdcard/Android/data/' + $package + '/files/'
$listing = @(& $Adb -s $Serial shell ls -1 $remote 2>&1)
if ($LASTEXITCODE -ne 0) { throw 'Evidence listing failed.' }
$names = @($listing | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ -cmatch ('^qa-tenant-' + [regex]::Escape($attempt) + '(?:-|\.)') })
$uniqueNames = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
foreach ($name in $names) {
    if ($name -cnotmatch '^[A-Za-z0-9_.-]+$' -or -not $uniqueNames.Add($name)) { throw 'Attempt evidence contains an unsafe or duplicate filename.' }
}
$stage = 'pull-attempt-evidence'
foreach ($name in $names) {
    & $Adb -s $Serial pull ($remote + $name) (Join-Path $OutputDirectory $name) 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Evidence pull failed.' }
}
if ($Scenario -eq 'leavePreview') {
    $stage = 'validate-complete-leave-preview-image-matrix'
    $locales = @('en','zh','bn','ms','th','hi','my','ta')
    $themes = @('light','dark')
    $expectedImages = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $expectedCaseKeys = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($locale in $locales) {
        foreach ($theme in $themes) {
            for ($caseIndex = 0; $caseIndex -lt $leavePreviewCases.Count; $caseIndex++) {
                $caseNumber = $caseIndex + 1
                $prefix = "qa-tenant-$attempt-$locale-$theme-leave-preview-case$caseNumber"
                [void]$expectedCaseKeys.Add("$locale|$theme|$caseNumber")
                [void]$expectedImages.Add("$prefix-form.png")
                [void]$expectedImages.Add("$prefix-summary.png")
                $stages = $leavePreviewCases[$caseIndex].expectedStages
                for ($stageIndex = 0; $stageIndex -lt $stages.Count; $stageIndex++) {
                    $stageNumber = $stageIndex + 1
                    [void]$expectedImages.Add("$prefix-stage$stageNumber-heading.png")
                    [void]$expectedImages.Add("$prefix-stage$stageNumber-mode.png")
                    for ($approverIndex = 0; $approverIndex -lt $stages[$stageIndex].approverUserIds.Count; $approverIndex++) {
                        $approverNumber = $approverIndex + 1
                        [void]$expectedImages.Add("$prefix-stage$stageNumber-approver$approverNumber.png")
                    }
                }
            }
        }
    }
    # Login helper screenshots are allowed; the preview family must match exactly, including
    # absence of legacy stage-only images, wrong languages/themes, or unexpected case numbers.
    $actualImages = @($names | Where-Object { $_ -clike '*-leave-preview-case*.png' })
    if ($actualImages.Count -eq 0 -or $actualImages.Count -ne $expectedImages.Count -or
        -not $expectedImages.SetEquals([string[]]$actualImages)) { throw 'Leave-preview screenshot matrix is incomplete or contains unexpected images.' }
    foreach ($name in $expectedImages) {
        $path = Join-Path $OutputDirectory $name
        if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -le 8) { throw 'Required preview image is missing or empty.' }
        $stream = [IO.File]::OpenRead($path)
        try {
            $header = [byte[]]::new(8)
            if ($stream.Read($header, 0, 8) -ne 8 -or [BitConverter]::ToString($header) -cne '89-50-4E-47-0D-0A-1A-0A') { throw 'Required preview evidence is not a PNG image.' }
        } finally { $stream.Dispose() }
    }
    $stage = 'validate-native-leave-preview-proof-and-cleanup'
    $proofName = "qa-tenant-$attempt-leave-preview-evidence.json"
    if (-not $uniqueNames.Contains($proofName)) { throw 'Attempt-scoped leave-preview proof is missing.' }
    try { $proof = Get-Content -LiteralPath (Join-Path $OutputDirectory $proofName) -Raw | ConvertFrom-Json }
    catch { throw 'Leave-preview proof could not be parsed; private content omitted.' }
    $proofFields = @('phase','passed','cleanupPassed','allNativeSignOutsCompleted','fallbackCleanup','lastStage','checks','scope')
    Assert-LeavePreviewObject $proof $proofFields $proofFields
    $expectedScope = 'Native read-only new-leave previews only; no submit, review, withdrawal or business write; private identifiers and fingerprints omitted'
    if ($proof.phase -cne 'leavePreview' -or $proof.scope -cne $expectedScope -or
        $proof.lastStage -cne 'verify-requests-balances-and-native-sign-out' -or
        $proof.fallbackCleanup -isnot [bool] -or $proof.fallbackCleanup -ne $false) { throw 'Native leave-preview proof scope or cleanup mode differs from the required acceptance.' }
    foreach ($field in @('passed','cleanupPassed','allNativeSignOutsCompleted')) {
        if ($proof.$field -isnot [bool] -or $proof.$field -ne $true) { throw 'Native leave-preview acceptance or cleanup did not pass.' }
    }
    if ($proof.checks -isnot [array] -or $proof.checks.Count -ne 40) { throw 'Native leave-preview proof requires 32 case records and eight data snapshots.' }
    $caseKeys = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $snapshotKeys = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $caseBooleans = @('serverAndRenderedPreviewMatched','submitRemainedDisabled','nativeBackClearedDraft','stageContentDisplayed','stageHeadingCaptured')
    foreach ($check in $proof.checks) {
        if ($check -isnot [pscustomobject] -or $check.language -isnot [string] -or $check.language -cnotin $locales) { throw 'Native proof has an invalid language record.' }
        if (@($check.PSObject.Properties.Name) -ccontains 'theme') {
            $fields = @('language','theme','case') + $caseBooleans
            Assert-LeavePreviewObject $check $fields $fields
            if ($check.theme -isnot [string] -or $check.theme -cnotin $themes -or
                -not (Test-LeavePreviewPositiveInt $check.case) -or $check.case -notin @(1,2)) { throw 'Native preview case coordinates invalid.' }
            $key = $check.language + '|' + $check.theme + '|' + $check.case
            if (-not $expectedCaseKeys.Contains($key) -or -not $caseKeys.Add($key)) { throw 'Native preview case matrix contains an unexpected or duplicate record.' }
            foreach ($field in $caseBooleans) {
                if ($check.$field -isnot [bool] -or $check.$field -ne $true) { throw 'A native preview case assertion did not pass.' }
            }
        } else {
            $fields = @('language','requestsUnchanged','balancesUnchanged')
            Assert-LeavePreviewObject $check $fields $fields
            if (-not $snapshotKeys.Add($check.language)) { throw 'Native data snapshot language is duplicated.' }
            foreach ($field in @('requestsUnchanged','balancesUnchanged')) {
                if ($check.$field -isnot [bool] -or $check.$field -ne $true) { throw 'Requests or balances changed during native preview.' }
            }
        }
    }
    if ($caseKeys.Count -ne 32 -or -not $caseKeys.SetEquals($expectedCaseKeys) -or
        $snapshotKeys.Count -ne 8 -or -not $snapshotKeys.SetEquals([string[]]$locales)) { throw 'Native preview proof does not cover the complete required matrix.' }
    $result.evidenceValidation = [ordered]@{
        passed = $true; expectedImages = $expectedImages.Count; actualImages = $actualImages.Count
        nativeCaseRecords = $caseKeys.Count; unchangedDataSnapshots = $snapshotKeys.Count
        nativeCleanupPassed = $true; nativeSignOutsCompleted = $true; fallbackCleanup = $false
    }
}
if ($Scenario -eq 'languages' -and $result.instrumentationPassed) {
    $stage = 'validate-primary-language-matrix-report'
    $primaryName = "qa-tenant-$attempt.json"
    if (-not $uniqueNames.Contains($primaryName)) { throw 'Primary language matrix report is missing.' }
    try { $primaryProof = Get-Content -LiteralPath (Join-Path $OutputDirectory $primaryName) -Raw | ConvertFrom-Json }
    catch { throw 'Primary language matrix report JSON invalid; private content omitted.' }
    if ($primaryProof.attempt -isnot [string] -or $primaryProof.phase -isnot [string] -or $primaryProof.version -isnot [string] -or
        $primaryProof.attempt -cne $attempt -or $primaryProof.phase -cne 'languages' -or $primaryProof.version -cne $ExpectedVersion) {
        throw 'Primary language matrix report does not match this attempt.'
    }
    $stage = 'normal-launch-owned-language-session'
    $normal = Invoke-LanguageMatrixCommand @('shell', 'am', 'start', '-W', '-n', ($package + '/com.workpasshub.android.MainActivity')) 30000
    $normalText = $normal.stdout + "`n" + $normal.stderr
    [IO.File]::WriteAllText((Join-Path $OutputDirectory 'session-normal-launch.txt'), (Protect-LanguageMatrixLog $normalText), [Text.UTF8Encoding]::new($false))
    $matrix.normalLaunch = [ordered]@{ exitCode = $normal.exitCode; timedOut = $normal.timedOut
        passed = -not $normal.timedOut -and $normal.exitCode -eq 0 -and $normalText -match '(?m)^Status:\s*ok\s*$' -and $normalText -notmatch '(?im)^(Error|Exception):' }
    if (-not $matrix.normalLaunch.passed) { throw 'Owned-session normal launch failed.' }
    $stage = 'force-stop-owned-language-session'
    $beforeStop = Get-LanguageMatrixProcessSnapshot
    if (-not $beforeStop.valid -or $beforeStop.processIds.Count -eq 0) { throw 'Normal app launch did not expose a live process.' }
    $stopped = Invoke-LanguageMatrixCommand @('shell', 'am', 'force-stop', $package)
    $afterStop = Get-LanguageMatrixProcessSnapshot
    $matrix.forceStop = [ordered]@{ exitCode = $stopped.exitCode; timedOut = $stopped.timedOut; before = $beforeStop; after = $afterStop
        passed = -not $stopped.timedOut -and $stopped.exitCode -eq 0 -and $afterStop.valid -and $afterStop.processIds.Count -eq 0 }
    $matrix.forceStop | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'session-force-stop.json') -Encoding utf8
    if (-not $matrix.forceStop.passed) { throw 'Host force-stop did not prove process death.' }
    $stage = 'verify-language-session-after-process-death'
    $matrix.restart = Invoke-LanguageMatrixPhase 'languagesRestart'
    if (-not $matrix.restart.instrumentationPassed) { Add-SafeRunError 'strict-language-restart-instrumentation' 'InstrumentationFailure' $matrix.restart.exitCode }
    $stage = 'validate-language-session-restart-proof'
    $proof = Read-LanguageMatrixProof 'restart'
    $restartBooleans = @('passed','startupLanguageMatched','freshProcess','sameIdentity','realBootstrapVerified','samePayrollRecord','sameLeaveBalanceAndRequestSnapshot','noAdditionalLogin')
    $restartFields = @('phase','attempt','preparePid','currentPid','expectedLanguage','lastStage','failureType') + $restartBooleans
    Assert-LanguageMatrixProofFields $proof $restartFields $restartBooleans 'languagesRestart'
    foreach ($field in $restartBooleans) { if ($proof.$field -ne $true) { throw 'A native session-restart assertion failed.' } }
    foreach ($field in @('preparePid','currentPid')) {
        if (($proof.$field -isnot [int] -and $proof.$field -isnot [long]) -or $proof.$field -le 0 -or $proof.$field -gt [int]::MaxValue) { throw 'Native process proof has an invalid PID.' }
    }
    if ($proof.expectedLanguage -isnot [string] -or $proof.lastStage -isnot [string] -or
        $proof.expectedLanguage -cne 'ta' -or $proof.preparePid -eq $proof.currentPid -or
        $proof.lastStage -cne 'restart-verified' -or $null -ne $proof.failureType) { throw 'Native session-restart proof did not establish a new Tamil process.' }
    $matrix.restartProofPassed = $true
    $matrix.hostProcessEvidencePassed = $matrix.restart.processQueriesPassed -and
        $matrix.restart.observedProcessIds -contains $proof.currentPid -and
        $proof.currentPid -notin $beforeStop.processIds -and
        @($matrix.restart.observedProcessIds | Where-Object { $_ -in $beforeStop.processIds -or $_ -eq $proof.preparePid }).Count -eq 0
    if (-not $matrix.hostProcessEvidencePassed) { throw 'Host samples did not independently establish the native verification process.' }
}
$stage = 'read-device-sdk'
$sdkText = (& $Adb -s $Serial shell getprop ro.build.version.sdk | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $sdkText -notmatch '^[0-9]+$') { throw 'Device SDK query failed.' }
$result.sdk = [int]$sdkText
} catch {
    Add-SafeRunError $stage $_.Exception.GetType().Name
} finally {
    # Cleanup runs while this attempt's service reverse is still available, including after
    # primary/restart failure. Native ownership checks must never revoke another session.
    if ($Scenario -eq 'languages' -and $matrixPrimaryStarted) {
        $cleanupStage = 'cleanup-owned-language-matrix-session'
        try {
            $matrix.cleanup = Invoke-LanguageMatrixPhase 'languagesCleanup'
            if (-not $matrix.cleanup.instrumentationPassed) { Add-SafeRunError 'strict-language-cleanup-instrumentation' 'InstrumentationFailure' $matrix.cleanup.exitCode }
            $cleanupStage = 'validate-owned-language-session-cleanup-proof'
            $proof = Read-LanguageMatrixProof 'cleanup'
            $cleanupBooleans = @('passed','checkpointFound','ownedSessionFound','nativeLogout','fallbackCleanup','sessionAbsent','languageRestored','themeRestored','checkpointRemoved','safeNoOp')
            $cleanupFields = @('phase','attempt','lastStage','failureType') + $cleanupBooleans
            Assert-LanguageMatrixProofFields $proof $cleanupFields $cleanupBooleans 'languagesCleanup'
            if ($proof.lastStage -isnot [string] -or $null -ne $proof.failureType) { throw 'Cleanup proof contains an invalid stage or a failure.' }
            if ($proof.safeNoOp) {
                if ($proof.checkpointFound -or $proof.ownedSessionFound -or $proof.nativeLogout -or $proof.fallbackCleanup -or $result.instrumentationPassed) {
                    throw 'Cleanup no-op is valid only for a failed primary that never owned a checkpoint.'
                }
                if ($proof.lastStage -cne 'cleanup-safe-no-op') { throw 'Cleanup no-op stage tag invalid.' }
            } else {
                if ($proof.lastStage -cne 'cleanup-verified') { throw 'Cleanup stage tag invalid.' }
                foreach ($field in @('checkpointFound','sessionAbsent','languageRestored','themeRestored','checkpointRemoved')) {
                    if ($proof.$field -ne $true) { throw 'Owned session or preferences were not fully cleaned up.' }
                }
                if ($proof.fallbackCleanup -or ($proof.ownedSessionFound -and -not $proof.nativeLogout) -or
                    ($result.instrumentationPassed -and (-not $proof.ownedSessionFound -or -not $proof.nativeLogout))) { throw 'Owned cleanup did not complete through native sign-out.' }
            }
            $matrix.cleanupProofPassed = $true
        } catch {
            $matrix.cleanupError = [ordered]@{ stage = $cleanupStage; type = $_.Exception.GetType().Name }
            Add-SafeRunError $cleanupStage $_.Exception.GetType().Name
        }
        # Restart/cleanup happen after the first evidence pull. Preserve their actual native
        # screenshots too; JSON booleans alone must not stand in for captured restored pages.
        try {
            $lateListing = Invoke-LanguageMatrixCommand @('shell', 'ls', '-1', ('/sdcard/Android/data/' + $package + '/files/')) 30000
            if ($lateListing.timedOut -or $lateListing.exitCode -ne 0) { throw 'Post-restart evidence listing failed.' }
            $lateNames = @($lateListing.stdout -split '\r?\n' | ForEach-Object { $_.Trim() } |
                Where-Object { $_ -cmatch ('^qa-tenant-' + [regex]::Escape($attempt) + '(?:-|\.)') })
            $lateUnique = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
            foreach ($name in $lateNames) {
                if ($name -cnotmatch '^[A-Za-z0-9_.-]+$' -or -not $lateUnique.Add($name)) { throw 'Post-restart evidence contains an unsafe or duplicate filename.' }
                $path = Join-Path $OutputDirectory $name
                if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
                    $pulled = Invoke-LanguageMatrixCommand @('pull', ('/sdcard/Android/data/' + $package + '/files/' + $name), $path) 30000
                    if ($pulled.timedOut -or $pulled.exitCode -ne 0) { throw 'Post-restart native image pull failed.' }
                }
            }
            if ($matrix.restartProofPassed) {
                foreach ($suffix in @('session-restored','payroll-detail-overview','leave-balance-restored')) {
                    $name = "qa-tenant-$attempt-ta-restart-$suffix.png"
                    $path = Join-Path $OutputDirectory $name
                    if (-not $lateUnique.Contains($name) -or -not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'A required restored-session page image is missing.' }
                    $stream = [IO.File]::OpenRead($path)
                    try {
                        $header = [byte[]]::new(8)
                        if ($stream.Length -le 8 -or $stream.Read($header, 0, 8) -ne 8 -or [BitConverter]::ToString($header) -cne '89-50-4E-47-0D-0A-1A-0A') { throw 'A required restored-session page image is not PNG.' }
                    } finally { $stream.Dispose() }
                }
                $matrix.restartImagesPassed = $true
            }
        } catch { Add-SafeRunError 'collect-post-restart-native-evidence' $_.Exception.GetType().Name }
        $matrix.passed = $result.instrumentationPassed -and $matrix.normalLaunch.passed -eq $true -and $matrix.forceStop.passed -eq $true -and
            $matrix.restart.instrumentationPassed -eq $true -and $matrix.restartProofPassed -and $matrix.hostProcessEvidencePassed -and $matrix.restartImagesPassed -and
            $matrix.cleanup.instrumentationPassed -eq $true -and $matrix.cleanupProofPassed
    }
    $restoration.before = if ($reverseCaptured) { $reverseBefore } else { $null }
    $restoration.beforeCaptured = $reverseCaptured
    $restoration.mutationAttempted = $reverseMutationAttempted
    if ($reverseMutationAttempted) {
        $restoration.status = 'failed'
        $restoration.restored = $false
        # Command and verification are independent: preserve both failures, and still record
        # the observed after-state if a restore command throws or returns nonzero.
        try {
            if ($oldTarget) { & $Adb -s $Serial reverse tcp:3108 $oldTarget | Out-Null }
            else { & $Adb -s $Serial reverse --remove tcp:3108 | Out-Null }
            $restoration.commandExitCode = $LASTEXITCODE
            if ($LASTEXITCODE -ne 0) { throw 'ADB reverse restore command returned nonzero.' }
        } catch { $restoreErrors.Add([ordered]@{ stage = 'restore-adb-reverse-command'; type = $_.Exception.GetType().Name }) }
        try {
            $reverseAfter = (& $Adb -s $Serial reverse --list | Out-String).Trim()
            $restoration.listExitCode = $LASTEXITCODE
            if ($LASTEXITCODE -ne 0) { throw 'ADB reverse after-state query returned nonzero.' }
            $restoration.after = $reverseAfter
            $beforeNormalized = @($reverseBefore -split '\r?\n' | Sort-Object) -join "`n"
            $afterNormalized = @($reverseAfter -split '\r?\n' | Sort-Object) -join "`n"
            if ($beforeNormalized -cne $afterNormalized) { throw 'ADB reverse differs from its captured configuration.' }
            $restoration.restored = $true
        } catch { $restoreErrors.Add([ordered]@{ stage = 'verify-adb-reverse-after-state'; type = $_.Exception.GetType().Name }) }
        if ($restoreErrors.Count -eq 0 -and $restoration.restored) { $restoration.status = 'verified' }
    }
    $restoration.errors = $restoreErrors.ToArray()
    try {
        $restoration | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'reverse-restoration.json') -Encoding utf8
    } catch {
        $restoreErrors.Add([ordered]@{ stage = 'persist-adb-reverse-restoration'; type = $_.Exception.GetType().Name })
        $restoration.status = 'failed'
        $restoration.errors = $restoreErrors.ToArray()
    }
}
# Only finalize after every command and reverse restoration has completed. Hashing failure
# also retains the failing initial manifest and is represented in the final result.
try {
    $result.evidence = @(Get-ChildItem -LiteralPath $OutputDirectory -File | Where-Object { $_.Name -ne 'result.json' } | ForEach-Object {
        [ordered]@{ name = $_.Name; sha256 = (Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant() }
    })
} catch { Add-SafeRunError 'hash-attempt-evidence' $_.Exception.GetType().Name }
$result.endedAt = [DateTimeOffset]::UtcNow.ToString('o')
$result.executionErrors = $runErrors.ToArray()
$result.primaryError = if ($runErrors.Count -gt 0) { $runErrors[0] } else { $null }
$result.restorationError = if ($restoreErrors.Count -gt 0) { $restoreErrors.ToArray() } else { $null }
$result.passed = $result.instrumentationPassed -and $runErrors.Count -eq 0 -and $restoreErrors.Count -eq 0 -and
    $restoration.status -eq 'verified' -and ($Scenario -ne 'leavePreview' -or $result.evidenceValidation.passed -eq $true) -and
    ($Scenario -ne 'languages' -or $matrix.passed -eq $true)
$resultPath = Join-Path (Resolve-Path -LiteralPath $OutputDirectory).Path 'result.json'
$pendingResultPath = Join-Path (Resolve-Path -LiteralPath $OutputDirectory).Path 'result.pending'
try {
    # Replace the initial failing manifest only once the complete result is durably written.
    [IO.File]::WriteAllText($pendingResultPath, ($result | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
    [IO.File]::Replace($pendingResultPath, $resultPath, [NullString]::Value)
} catch {
    Add-SafeRunError 'persist-final-result' $_.Exception.GetType().Name
    $result.passed = $false
    $result.executionErrors = $runErrors.ToArray()
    $result.primaryError = $runErrors[0]
    # If persistence itself failed, make a bounded attempt to leave a failing final manifest.
    # Keep the original execution/restoration records and do not convert this to a pass.
    try { [IO.File]::WriteAllText($resultPath, ($result | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false)) }
    catch { throw 'Final failing result could not be persisted; this attempt is unsuccessful.' }
}
$result | ConvertTo-Json -Depth 10
if (-not $result.passed) { throw 'Live native scenario failed; execution and restoration failures are preserved separately in result.json.' }
