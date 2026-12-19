param(
    [Parameter(Mandatory = $true)][string]$Adb,
    [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9._:-]+$')][string]$Serial,
    [Parameter(Mandatory = $true)][string]$MainApk,
    [Parameter(Mandatory = $true)][string]$TestApk,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Use a fresh output directory; preserve prior evidence.' }
$adbPath = (Resolve-Path -LiteralPath $Adb).Path
$mainPath = (Resolve-Path -LiteralPath $MainApk).Path
$testPath = (Resolve-Path -LiteralPath $TestApk).Path
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
$evidenceDirectory = (Resolve-Path -LiteralPath $OutputDirectory).Path
$package = 'com.workpasshub.android.debug'
$testPackage = $package + '.test'
$testClass = 'com.workpasshub.android.ProcessLanguagePersistenceQaTest'
$runner = $testPackage + '/androidx.test.runner.AndroidJUnitRunner'
$attempt = 'process-language-' + [Guid]::NewGuid().ToString('N')
$utf8 = [Text.UTF8Encoding]::new($false)

function Save-Text([string]$Name, [string]$Value) {
    [IO.File]::WriteAllText((Join-Path $evidenceDirectory $Name), $Value, $utf8)
}
function Save-Json([string]$Name, $Value) {
    Save-Text $Name (ConvertTo-Json -InputObject $Value -Depth 10)
}
function New-AdbProcess([string[]]$Arguments) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $adbPath
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    foreach ($argument in (@('-s', $Serial) + $Arguments)) { $info.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $info
    if (-not $process.Start()) { $process.Dispose(); throw 'Unable to start the ADB helper.' }
    return $process
}
function Invoke-AdbText([string[]]$Arguments, [int]$TimeoutMilliseconds = 120000) {
    $process = New-AdbProcess $Arguments
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        $timedOut = -not $process.WaitForExit($TimeoutMilliseconds)
        if ($timedOut) { $process.Kill($true); $process.WaitForExit() }
        return [ordered]@{
            exitCode = $process.ExitCode
            timedOut = $timedOut
            stdout = $stdout.GetAwaiter().GetResult()
            stderr = $stderr.GetAwaiter().GetResult()
        }
    } finally { $process.Dispose() }
}
function Combined-Output($Result) { return $Result.stdout + "`n" + $Result.stderr }
function Get-AppProcessSnapshot([int]$TimeoutMilliseconds = 10000) {
    $query = Invoke-AdbText @('shell', 'pidof', $package) $TimeoutMilliseconds
    $value = $query.stdout.Trim()
    $valid = -not $query.timedOut -and $query.stderr.Trim().Length -eq 0 -and (
        ($query.exitCode -eq 0 -and $value -match '^[0-9]+(?:\s+[0-9]+)*$') -or
        ($query.exitCode -eq 1 -and $value.Length -eq 0)
    )
    return [ordered]@{
        at = [DateTimeOffset]::UtcNow.ToString('o')
        exitCode = $query.exitCode
        valid = $valid
        processIds = @(if ($valid -and $value.Length -gt 0) { $value -split '\s+' | ForEach-Object { [int]$_ } })
        output = (Combined-Output $query).Trim()
    }
}
function Get-InstalledHash([string]$Name) {
    $query = Invoke-AdbText @('shell', 'pm', 'path', $Name)
    $pathLines = @($query.stdout.Trim() -split '\r?\n')
    if ($query.timedOut -or $query.exitCode -ne 0 -or $pathLines.Count -ne 1 -or
        $pathLines[0] -notmatch '^package:(/data/app/[A-Za-z0-9/_+=.~-]+/base\.apk)$') {
        throw "Unable to locate the installed APK for $Name."
    }
    $installedPath = $Matches[1]
    $digest = Invoke-AdbText @('shell', 'sha256sum', $installedPath)
    if ($digest.timedOut -or $digest.exitCode -ne 0 -or $digest.stdout -notmatch '^([a-fA-F0-9]{64})\s') {
        throw "Unable to hash the installed APK for $Name."
    }
    return $Matches[1].ToLowerInvariant()
}
function Invoke-LanguagePhase([ValidateSet('prepare', 'verify', 'restore')][string]$Phase) {
    $selector = $testClass + '#' + $Phase
    $samples = [Collections.Generic.List[object]]::new()
    $record = [ordered]@{
        phase = $Phase; selector = $selector
        startedAt = [DateTimeOffset]::UtcNow.ToString('o'); endedAt = $null
        exitCode = $null; timedOut = $false; hostError = $null
        instrumentationPassed = $false; passed = $false; observedProcessIds = @()
        instrumentationLog = "$Phase-instrumentation.txt"; processLog = "$Phase-processes.json"
    }
    $process = $null
    $stdoutTask = $null
    $stderrTask = $null
    try {
        $process = New-AdbProcess @('shell', 'am', 'instrument', '-w', '-r', '-e', 'class', $selector,
            '-e', 'phase', $Phase, '-e', 'attempt', $attempt, $runner)
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        $watch = [Diagnostics.Stopwatch]::StartNew()
        while (-not $process.HasExited) {
            $samples.Add((Get-AppProcessSnapshot))
            if ($watch.Elapsed.TotalSeconds -gt 240) {
                $record.timedOut = $true
                $stopped = Invoke-AdbText @('shell', 'am', 'force-stop', $package) 15000
                Save-Text "$Phase-timeout-force-stop.txt" (Combined-Output $stopped)
                if (-not $process.WaitForExit(5000)) { $process.Kill($true); $process.WaitForExit() }
                break
            }
            [void]$process.WaitForExit(500)
        }
        $record.exitCode = $process.ExitCode
    } catch {
        $record.hostError = $_.Exception.Message
    } finally {
        if ($null -ne $process) {
            if (-not $process.HasExited) {
                # Stop only this test's app before the guaranteed restoration phase.
                try {
                    $stopped = Invoke-AdbText @('shell', 'am', 'force-stop', $package) 15000
                    Save-Text "$Phase-abort-force-stop.txt" (Combined-Output $stopped)
                } catch {
                    $record.hostError = ($record.hostError, $_.Exception.Message | Where-Object { $_ }) -join '; '
                }
                if (-not $process.WaitForExit(5000)) { $process.Kill($true); $process.WaitForExit() }
            }
            $process.Dispose()
        }
        $stdoutText = if ($null -ne $stdoutTask) { $stdoutTask.GetAwaiter().GetResult() } else { '' }
        $stderrText = if ($null -ne $stderrTask) { $stderrTask.GetAwaiter().GetResult() } else { '' }
        Save-Text "$Phase-stdout.txt" $stdoutText
        Save-Text "$Phase-stderr.txt" $stderrText
        $raw = $stdoutText + "`n" + $stderrText
        Save-Text $record.instrumentationLog $raw
        Save-Json $record.processLog @($samples)
        $record.observedProcessIds = @($samples | Where-Object { $_.valid } | ForEach-Object { $_.processIds } | Sort-Object -Unique)
        $record.instrumentationPassed = Test-AndroidInstrumentationResult -Text $raw -Selector $selector
        $record.passed = $record.exitCode -eq 0 -and -not $record.timedOut -and
            $null -eq $record.hostError -and $record.instrumentationPassed
        $record.endedAt = [DateTimeOffset]::UtcNow.ToString('o')
    }
    return $record
}

$result = [ordered]@{
    scope = 'Tamil language persistence across a host force-stop and separate instrumentation process; logged-out fixture only; no session or business writes'
    serial = $Serial; attempt = $attempt
    startedAt = [DateTimeOffset]::UtcNow.ToString('o'); endedAt = $null
    mainSha256 = (Get-FileHash -LiteralPath $mainPath -Algorithm SHA256).Hash.ToLowerInvariant()
    testSha256 = (Get-FileHash -LiteralPath $testPath -Algorithm SHA256).Hash.ToLowerInvariant()
    runnerSha256 = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant()
    parserSha256 = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'instrumentation-result.ps1') -Algorithm SHA256).Hash.ToLowerInvariant()
    installedHashesVerified = $false
    prepare = $null; normalLaunch = $null; forceStop = $null; verify = $null; restore = $null
    processEvidencePassed = $false; restoration = 'not-needed-no-language-phase-started'
    primaryError = $null; restorationError = $null; passed = $false
    deviceSettings = 'This runner does not change density, font scale, ADB reverse, or theme.'
}
$phaseStarted = $false
try {
    foreach ($entry in @(@('main', $mainPath), @('tests', $testPath))) {
        $install = Invoke-AdbText @('install', '-r', $entry[1])
        Save-Text "install-$($entry[0]).txt" (Combined-Output $install)
        if ($install.timedOut -or $install.exitCode -ne 0 -or $install.stdout -notmatch '(?m)^Success\s*$') {
            throw "Install failed: $($entry[0])."
        }
    }
    if ((Get-InstalledHash $package) -ne $result.mainSha256 -or (Get-InstalledHash $testPackage) -ne $result.testSha256) {
        throw 'Installed APKs differ from the requested artifacts.'
    }
    $result.installedHashesVerified = $true
    $phaseStarted = $true
    $result.prepare = Invoke-LanguagePhase 'prepare'
    if (-not $result.prepare.passed) { throw 'Language preparation failed; inspect prepare-instrumentation.txt.' }

    # Instrumentation normally exits its app process. Launch the regular Activity so the
    # following force-stop must kill a live app, rather than succeeding against no process.
    $component = $package + '/com.workpasshub.android.MainActivity'
    $launch = Invoke-AdbText @('shell', 'am', 'start', '-W', '-n', $component) 30000
    Save-Text 'normal-launch-stdout.txt' $launch.stdout
    Save-Text 'normal-launch-stderr.txt' $launch.stderr
    $result.normalLaunch = [ordered]@{
        component = $component; exitCode = $launch.exitCode; timedOut = $launch.timedOut
        statusOk = $launch.stdout -match '(?m)^Status:\s*ok\s*$'
        observedProcessIds = @(); passed = $false
    }
    if ($launch.timedOut -or $launch.exitCode -ne 0 -or -not $result.normalLaunch.statusOk) {
        throw 'The normal app launch did not complete successfully; inspect normal-launch stdout/stderr.'
    }
    $launchSamples = [Collections.Generic.List[object]]::new()
    $launchWatch = [Diagnostics.Stopwatch]::StartNew()
    do {
        $beforeStop = Get-AppProcessSnapshot 2000
        $launchSamples.Add($beforeStop)
        if ($beforeStop.valid -and $beforeStop.processIds.Count -gt 0) { break }
        if ($launchWatch.Elapsed.TotalSeconds -ge 15) { break }
        Start-Sleep -Milliseconds 250
    } while ($true)
    Save-Json 'normal-launch-processes.json' @($launchSamples)
    $result.normalLaunch.observedProcessIds = @($launchSamples | Where-Object { $_.valid } | ForEach-Object { $_.processIds } | Sort-Object -Unique)
    $result.normalLaunch.passed = $beforeStop.valid -and $beforeStop.processIds.Count -gt 0
    Save-Json 'process-before-force-stop.json' $beforeStop
    if (-not $result.normalLaunch.passed) { throw 'A live normal app process was not observed within the launch deadline; force-stop cannot be counted.' }
    $stop = Invoke-AdbText @('shell', 'am', 'force-stop', $package)
    Save-Text 'force-stop.txt' (Combined-Output $stop)
    $afterStop = Get-AppProcessSnapshot
    Save-Json 'process-after-force-stop.json' $afterStop
    $result.forceStop = [ordered]@{
        exitCode = $stop.exitCode; timedOut = $stop.timedOut
        before = $beforeStop; after = $afterStop
        passed = -not $stop.timedOut -and $stop.exitCode -eq 0 -and
            $beforeStop.valid -and $beforeStop.processIds.Count -gt 0 -and $afterStop.valid -and $afterStop.processIds.Count -eq 0
    }
    if (-not $result.forceStop.passed) { throw 'Host force-stop did not prove the app process had stopped.' }

    $result.verify = Invoke-LanguagePhase 'verify'
    if (-not $result.verify.passed) { throw 'Language persistence verification failed; inspect verify-instrumentation.txt.' }
    $priorProcessIds = @($result.prepare.observedProcessIds + $beforeStop.processIds | Sort-Object -Unique)
    $overlap = @($result.verify.observedProcessIds | Where-Object { $_ -in $priorProcessIds })
    $result.processEvidencePassed = $result.prepare.observedProcessIds.Count -gt 0 -and
        $result.verify.observedProcessIds.Count -gt 0 -and $overlap.Count -eq 0
    if (-not $result.processEvidencePassed) { throw 'Native verification passed but distinct host-observed process IDs were not established.' }
} catch {
    $result.primaryError = $_.Exception.Message
} finally {
    if ($phaseStarted) {
        $result.restoration = 'attempting'
        try {
            $result.restore = Invoke-LanguagePhase 'restore'
            if (-not $result.restore.passed) { throw 'Original language restoration failed; inspect restore-instrumentation.txt.' }
            $result.restoration = 'verified'
        } catch {
            $result.restoration = 'failed'
            $result.restorationError = $_.Exception.Message
        }
    }
    $result.endedAt = [DateTimeOffset]::UtcNow.ToString('o')
    $result.passed = $null -eq $result.primaryError -and $null -eq $result.restorationError -and
        $result.installedHashesVerified -and $result.processEvidencePassed -and $result.restoration -eq 'verified'
    $result.evidence = @(Get-ChildItem -LiteralPath $evidenceDirectory -File | ForEach-Object {
        [ordered]@{ name = $_.Name; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    })
    Save-Json 'result.json' $result
}
$result | ConvertTo-Json -Depth 10
if (-not $result.passed) {
    $failures = @($result.primaryError, $result.restorationError | Where-Object { $_ })
    throw ('Process-language acceptance failed: ' + ($failures -join ' ') + ' Evidence: ' + (Join-Path $evidenceDirectory 'result.json'))
}
