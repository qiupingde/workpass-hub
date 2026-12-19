$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'instrumentation-result.ps1')
function Output-For([string[]]$Methods=@('sampleMethod'),[string]$ClassName='com.workpasshub.android.LiveSampleTest',[int]$Status=0){
 $lines=@()
 foreach($method in $Methods){foreach($code in @(1,$Status)){$lines+=@("INSTRUMENTATION_STATUS: class=$ClassName","INSTRUMENTATION_STATUS: test=$method","INSTRUMENTATION_STATUS: numtests=$($Methods.Count)","INSTRUMENTATION_STATUS_CODE: $code")}}
 $lines+=@("OK ($($Methods.Count) tests)",'INSTRUMENTATION_CODE: -1')
 return $lines -join "`n"
}
$selector='com.workpasshub.android.LiveSampleTest#sampleMethod';$good=Output-For
$cases=@(
 @{name='one-real-method';text=$good;selector=$selector;expected=$true},
 @{name='class-all-methods';text=(Output-For -Methods @('one','two'));selector='com.workpasshub.android.LiveSampleTest';expected=$true},
 @{name='ignored-minus3';text=(Output-For -Status -3);selector=$selector;expected=$false},
 @{name='assumption-minus4-even-OK';text=(Output-For -Status -4);selector=$selector;expected=$false},
 @{name='failure-minus2';text=(Output-For -Status -2);selector=$selector;expected=$false},
 @{name='error-minus1';text=(Output-For -Status -1);selector=$selector;expected=$false},
 @{name='zero-tests';text="OK (0 tests)`nINSTRUMENTATION_CODE: -1";selector=$selector;expected=$false},
 @{name='summary-only';text="OK (1 test)`nINSTRUMENTATION_CODE: -1";selector=$selector;expected=$false},
 @{name='wrong-method';text=(Output-For -Methods @('unexpected'));selector=$selector;expected=$false},
 @{name='wrong-class';text=(Output-For -ClassName 'com.workpasshub.android.WrongTest');selector=$selector;expected=$false},
 @{name='missing-start';text=($good -replace '(?s)^.*?INSTRUMENTATION_STATUS_CODE: 1\n','');selector=$selector;expected=$false},
 @{name='incomplete-method';text=($good -replace 'INSTRUMENTATION_STATUS_CODE: 0','');selector=$selector;expected=$false},
 @{name='summary-count-mismatch';text=($good -replace 'OK \(1 tests\)','OK (2 tests)');selector=$selector;expected=$false},
 @{name='reported-count-mismatch';text=($good -replace 'numtests=1','numtests=2');selector=$selector;expected=$false},
 @{name='duplicate-completion';text=($good -replace 'OK \(1 tests\)',(($good -split 'OK')[0]+"`nOK (1 tests)"));selector=$selector;expected=$false},
 @{name='abort-after-success';text=($good+"`nINSTRUMENTATION_ABORTED: crashed");selector=$selector;expected=$false},
 @{name='missing-final-code';text=($good -replace 'INSTRUMENTATION_CODE: -1','');selector=$selector;expected=$false}
)
$results=@()
foreach($case in $cases){$actual=Test-AndroidInstrumentationResult -Text $case.text -Selector $case.selector;if($actual -ne $case.expected){throw "Parser fixture failed: $($case.name)"};$results+=@{name=$case.name;expected=$case.expected;actual=$actual;passed=$true}}
$bindings=@()
foreach($file in Get-ChildItem $PSScriptRoot -Filter 'run-*.ps1'){
 $source=Get-Content $file.FullName -Raw
 if($source -notmatch "instrumentation-result.ps1"){throw "Missing shared parser: $($file.Name)"}
 $instrument=[regex]::Match($source,"'class',((?:`"[^`"]+`"|'[^']+'|\`$[A-Za-z]+))")
 $parser=[regex]::Match($source,'Test-AndroidInstrumentationResult[^\r\n]* -Selector (.+)')
 if(-not $instrument.Success -or -not $parser.Success -or $instrument.Groups[1].Value.Trim() -cne $parser.Groups[1].Value.Trim()){throw "Selector differs: $($file.Name)"}
 if($source -match '\$(pass|passed)=.* -match .*OK'){throw "Old summary-only gate remains: $($file.Name)"}
 $expression=$parser.Groups[1].Value.Trim()
 $resolved=if($expression -eq '$class'){$selector}else{$expression.Trim('"',"'").Replace('$($methods[$Phase])','sampleMethod').Replace('$testClass','LiveSampleTest').Replace('$Class','LiveSampleTest#sampleMethod')}
 $parts=$resolved -split '#',2;$method=if($parts.Count -eq 2){$parts[1]}else{'sampleMethod'}
 $output=Output-For -ClassName $parts[0] -Methods @($method)
 if(-not(Test-AndroidInstrumentationResult -Text $output -Selector $resolved)){throw "Adapter rejected valid expected execution: $($file.Name)"}
 if(Test-AndroidInstrumentationResult -Text ($output -replace 'INSTRUMENTATION_STATUS_CODE: 0','INSTRUMENTATION_STATUS_CODE: -4') -Selector $resolved){throw "Adapter accepted assumption skip: $($file.Name)"}
 $bindings+=@{runner=$file.Name;selectorExpression=$expression;validAccepted=$true;assumptionRejected=$true}
}
[ordered]@{parserFixtures=$results;officialRunnerAdapters=$bindings;passed=$true}|ConvertTo-Json -Depth 5
