<#
  Usage Monitor for Claude - local harvest host (native messaging).
  The browser starts it when the extension asks, it reads this PC's Claude Code usage with ccusage, returns the daily
  totals to the extension, then exits. Nothing runs in the background and NOTHING is sent anywhere: the numbers are only
  shown in the extension. Only two fixed requests are accepted ("status", "collect"); no command from the extension is ever run.
#>
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:PSModulePath = (($env:PSModulePath -split ';') | Where-Object { $_ -and $_ -notmatch '\\PowerShell\\(7|Modules)' }) -join ';'
# PATH read again from the registry (+ Bun folder): the browser may have started before Bun / Node.js was installed
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + (Join-Path $env:USERPROFILE '.bun\bin')

function Read-Msg {
    $in = [Console]::OpenStandardInput(); $len = New-Object byte[] 4
    if ($in.Read($len, 0, 4) -ne 4) { return $null }
    $n = [BitConverter]::ToInt32($len, 0); if ($n -le 0 -or $n -gt 4096) { return $null }
    $buf = New-Object byte[] $n; $got = 0
    while ($got -lt $n) { $r = $in.Read($buf, $got, $n - $got); if ($r -le 0) { break }; $got += $r }
    try { return ([Text.Encoding]::UTF8.GetString($buf, 0, $got) | ConvertFrom-Json) } catch { return $null }
}
function Write-Msg($obj) {
    $b = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 6))
    $out = [Console]::OpenStandardOutput(); $out.Write([BitConverter]::GetBytes([int]$b.Length), 0, 4); $out.Write($b, 0, $b.Length); $out.Flush()
}
function Find-Runner { foreach ($c in 'bunx', 'npx') { $g = Get-Command $c -ErrorAction SilentlyContinue; if ($g) { return $c } }; return $null }

$m = Read-Msg
if (-not $m -or ($m.cmd -ne 'status' -and $m.cmd -ne 'collect')) { Write-Msg @{ ok = $false; msg = 'unknown request' }; exit 0 }
$runner = Find-Runner
if ($m.cmd -eq 'status') { Write-Msg @{ ok = [bool]$runner; msg = $(if ($runner) { 'ready' } else { 'neither Bun nor Node.js found: run the install command again' }) }; exit 0 }
if (-not $runner) { Write-Msg @{ ok = $false; msg = 'neither Bun nor Node.js found: run the install command again' }; exit 0 }

$cc = if ($runner -eq 'npx') { @('--yes', 'ccusage@20.1.2') } else { @('ccusage@20.1.2') }      # pinned version (supply chain)
try {
    # run in a separate process with an EMPTY input and the output in a file (it must not touch the browser's message pipe)
    $exe = (Get-Command $runner).Source; if ($exe -like '*.ps1') { $exe = [IO.Path]::ChangeExtension($exe, 'cmd') }
    $tmp = Join-Path $env:TEMP ('usage-monitor-' + [guid]::NewGuid().ToString('N').Substring(0, 8)); Set-Content -Path ($tmp + '.in') -Value '' -NoNewline
    $p = Start-Process $exe -ArgumentList ((@($cc) + @('daily', '--breakdown', '--json')) -join ' ') -WindowStyle Hidden -RedirectStandardInput ($tmp + '.in') -RedirectStandardOutput ($tmp + '.out') -RedirectStandardError ($tmp + '.err') -PassThru
    $null = $p.Handle
    if (-not $p.WaitForExit(300000)) { try { $p.Kill() } catch { }; Write-Msg @{ ok = $false; msg = 'ccusage took too long (over 5 min)' }; exit 0 }
    $raw = [IO.File]::ReadAllText($tmp + '.out'); $code = $p.ExitCode
    $errLine = ((Get-Content ($tmp + '.err') -ErrorAction SilentlyContinue) | Where-Object { $_.Trim() } | Select-Object -Last 1)
    Remove-Item ($tmp + '.in'), ($tmp + '.out'), ($tmp + '.err') -Force -ErrorAction SilentlyContinue
    if ($code -ne 0) { Write-Msg @{ ok = $false; msg = "ccusage failed (code $code): $errLine" }; exit 0 }
    $a = $raw.IndexOf('{'); $b = $raw.LastIndexOf('}')
    if ($a -lt 0 -or $b -le $a) { Write-Msg @{ ok = $false; msg = 'ccusage returned no data' }; exit 0 }
    $doc = $raw.Substring($a, $b - $a + 1) | ConvertFrom-Json
    # compact form (numbers only): [date, [[model, input, output, cacheWrite, cacheRead, cost], ...]]
    $days = @()
    foreach ($d in @($doc.daily)) {
        $rows = @(); foreach ($x in @($d.modelBreakdowns)) { if ($x -and $x.modelName) { $rows += , @([string]$x.modelName, [long]$x.inputTokens, [long]$x.outputTokens, [long]$x.cacheCreationTokens, [long]$x.cacheReadTokens, [double]$x.cost) } }
        $day = if ($d.period) { [string]$d.period } else { [string]$d.date }; if ($rows.Count -and $day) { $days += , @($day, $rows) }
    }
    Write-Msg @{ ok = $true; msg = "$($days.Count) day(s) read"; daily = $days; agents = @($doc.daily | ForEach-Object { $_.metadata.agents } | Where-Object { $_ } | Sort-Object -Unique) }
} catch { Write-Msg @{ ok = $false; msg = 'host error: ' + $_.Exception.Message } }
