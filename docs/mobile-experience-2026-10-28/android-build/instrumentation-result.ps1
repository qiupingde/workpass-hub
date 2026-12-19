# Shared parser for AndroidJUnitRunner -r output. Summary text alone cannot distinguish skips.
function Test-AndroidInstrumentationResult {
 param([Parameter(Mandatory=$true)][string]$Text,[Parameter(Mandatory=$true)][string]$Selector)
 if($Selector -notmatch '^(?<class>[A-Za-z_][A-Za-z0-9_.]*)(?:#(?<method>[A-Za-z_][A-Za-z0-9_]*))?$'){return $false}
 $expectedClass=$Matches['class'];$expectedMethod=$Matches['method']
 if($Text -match '(?m)^INSTRUMENTATION_STATUS_CODE:\s*-[1-4]\s*$' -or $Text -match '(?m)^(FAILURES!!!|INSTRUMENTATION_FAILED:|INSTRUMENTATION_ABORTED:)'){return $false}
 $summaries=[regex]::Matches($Text,'(?m)^OK \(([1-9][0-9]*) tests?\)\s*$')
 if($summaries.Count -ne 1 -or $Text -notmatch '(?m)^INSTRUMENTATION_CODE:\s*-1\s*$'){return $false}
 $expectedCount=[int]$summaries[0].Groups[1].Value
 if($expectedMethod -and $expectedCount -ne 1){return $false}
 $started=[Collections.Generic.HashSet[string]]::new()
 $completed=[Collections.Generic.HashSet[string]]::new()
 $fields=@{}
 foreach($line in ($Text -split '\r?\n')){
  if($line -match '^INSTRUMENTATION_STATUS: (class|test|numtests)=(.*)$'){$fields[$Matches[1]]=$Matches[2].Trim();continue}
  if($line -notmatch '^INSTRUMENTATION_STATUS_CODE:\s*(-?[0-9]+)\s*$'){continue}
  $code=[int]$Matches[1]
  if($code -notin @(0,1)){return $false}
  if($fields['class'] -ne $expectedClass -or -not $fields['test'] -or $fields['numtests'] -notmatch '^[1-9][0-9]*$' -or [int]$fields['numtests'] -ne $expectedCount){return $false}
  if($expectedMethod -and $fields['test'] -ne $expectedMethod){return $false}
  $key=$fields['class']+'#'+$fields['test']
  if($code -eq 1){if(-not $started.Add($key)){return $false}}
  elseif(-not $started.Contains($key) -or -not $completed.Add($key)){return $false}
  $fields=@{}
 }
 return $started.Count -eq $expectedCount -and $completed.Count -eq $expectedCount -and $started.SetEquals($completed)
}
