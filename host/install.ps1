<#
  Usage Monitor for Claude - LOCAL HARVEST installer (Windows, no admin rights).
  Lets the extension show your Claude Code usage (read on this PC by ccusage). Nothing is ever sent anywhere.

  Install (download, then run as a local script; the "irm | iex" form is avoided because antivirus software flags it):
      iwr https://raw.githubusercontent.com/ThomasPixelsOf/Claude-Web-Extension-Monitor/main/host/install.ps1 -OutFile "$env:TEMP\usage-monitor-install.ps1"
      powershell -NoProfile -ExecutionPolicy RemoteSigned -File "$env:TEMP\usage-monitor-install.ps1"
  Uninstall: same, with -Remove at the end of the second line (removes ONLY what this installer added).

  Each step CHECKS what already exists and only does what is missing:
    1. Bun or Node.js: the installed one is used (Bun if both); none -> Bun is installed with winget; then ccusage is prepared;
    2. the host program in %LOCALAPPDATA%\UsageMonitorForClaude;
    3. the browsers where the extension is installed (and only those) are told where the host is.
#>
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$Raw  = 'https://raw.githubusercontent.com/ThomasPixelsOf/Claude-Web-Extension-Monitor/main/host'
$Name = 'com.usagemonitor.harvest'
$Dir  = Join-Path $env:LOCALAPPDATA 'UsageMonitorForClaude'
$FirefoxId = 'claude-web-extension-monitor@extension'
$Keys = @('HKCU:\Software\Google\Chrome\NativeMessagingHosts', 'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts', 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts', 'HKCU:\Software\Chromium\NativeMessagingHosts', 'HKCU:\Software\Vivaldi\NativeMessagingHosts')
$FirefoxKey = 'HKCU:\Software\Mozilla\NativeMessagingHosts'
$StateFile = Join-Path $Dir 'installed.json'

# ---------------------------------------------------------------- display (symbols built at run time)
$S = @{ ok = [string][char]0x2714; todo = '!'; bad = [string][char]0x2716; line = [string][char]0x2500; dot = [string][char]0x00B7; arrow = [string][char]0x2192 }
$Spin = @(0x280B, 0x2819, 0x2839, 0x2838, 0x283C, 0x2834, 0x2826, 0x2827, 0x2807, 0x280F) | ForEach-Object { [string][char]$_ }
$Total = 3; $script:notes = @()
function Rule { Write-Host ('  ' + ($S.line * 46)) -ForegroundColor DarkGray }
$script:live = -not [Console]::IsOutputRedirected
$script:stepN = 0; $script:stepT = ''
function Fmt($sym, $desc) { ('{0,4}% ' -f [Math]::Round(100 * $script:stepN / $Total)) + $sym + ' : [' + $script:stepN + '/' + $Total + '] ' + $script:stepT + $(if ($desc) { ' ' + $S.dot + ' ' + $desc } else { '' }) }
function Paint($txt, $color) { if (-not $script:live) { return }; $w = [Math]::Max(20, [Console]::WindowWidth - 1); $t = if ($txt.Length -gt $w) { $txt.Substring(0, $w) } else { $txt.PadRight($w) }; Write-Host ("`r" + $t) -NoNewline -ForegroundColor $color }
function Label($n, $t) { $script:stepN = $n; $script:stepT = $t; Paint (Fmt $Spin[0] 'checking') 'Cyan' }
function Wait-Spin($proc, $what) { if (-not $script:live) { $proc.WaitForExit(); return }; $i = 0; while (-not $proc.HasExited) { Paint (Fmt $Spin[$i % $Spin.Count] ($what + '...')) 'Cyan'; Start-Sleep -Milliseconds 90; $i++ } }
function Done($kind, $detail) { $sym = @{ ok = $S.ok; todo = $S.todo; bad = $S.bad }[$kind]; $c = @{ ok = 'Green'; todo = 'Yellow'; bad = 'Red' }[$kind]; if ($script:live) { Paint (Fmt $sym $detail) $c; Write-Host '' } else { Write-Host ('  ' + (Fmt $sym $detail)) -ForegroundColor $c } }
function Note($t) { $script:notes += $t }
function Fail($msg) { Done 'bad' $msg; Write-Host ''; exit 1 }
function Read-State { if (Test-Path $StateFile) { try { return (Get-Content $StateFile -Raw | ConvertFrom-Json) } catch { } }; return $null }
function Find-CcusageCache {
    $r = @(Get-ChildItem (Join-Path $env:USERPROFILE '.bun\install\cache') -Directory -Filter 'ccusage@20.1.2*' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
    foreach ($d in @(Get-ChildItem (Join-Path $env:LOCALAPPDATA 'npm-cache\_npx') -Directory -ErrorAction SilentlyContinue)) { $pj = Join-Path $d.FullName 'node_modules\ccusage\package.json'; if ((Test-Path $pj) -and ((Get-Content $pj -Raw | ConvertFrom-Json).version -eq '20.1.2')) { $r += $d.FullName } }
    return $r
}
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + (Join-Path $env:USERPROFILE '.bun\bin') }
function Find-Runner { foreach ($c in 'bunx', 'npx') { if (Get-Command $c -ErrorAction SilentlyContinue) { return $c } }; return $null }

Write-Host ''
Write-Host ('  Usage Monitor for Claude ' + $S.dot + ' local harvest') -ForegroundColor White
Rule

# ================================================================ UNINSTALL
if ($Remove) {
    $Total = 4; $st = Read-State
    Label 1 'Bun / Node.js'
    if ($st -and $st.bun_added) {
        if (Get-Command winget -ErrorAction SilentlyContinue) { $p = Start-Process winget -ArgumentList 'uninstall --id Oven-sh.Bun -e --silent' -WindowStyle Hidden -PassThru; Wait-Spin $p 'removing Bun'; Done 'ok' 'Bun removed (added by this installer)' }
        else { Done 'todo' 'winget missing: remove Bun from Windows Settings' }
    } else { Done 'ok' 'kept (already installed before)' }
    Label 2 'ccusage'
    $gone = 0; if ($st -and $st.ccusage_cache_added) { foreach ($c in @($st.ccusage_cache_added)) { if ($c -and (Test-Path $c)) { Remove-Item $c -Recurse -Force; $gone++ } } }
    if ($gone) { Done 'ok' "cache removed ($gone)" } else { Done 'ok' 'kept (already there before)' }
    Label 3 'Browsers'
    $n = 0; foreach ($k in $Keys + $FirefoxKey) { $p = Join-Path $k $Name; if (Test-Path $p) { Remove-Item $p -Force; $n++ } }
    Done 'ok' "$n declaration(s) removed"
    Label 4 'Host program'
    if (Test-Path $Dir) { Remove-Item $Dir -Recurse -Force; Done 'ok' 'removed' } else { Done 'ok' 'already absent' }
    Rule
    Write-Host ('  ' + $S.ok + ' Uninstalled ' + $S.dot + ' remove the extension from your browser too if you want') -ForegroundColor Green
    Write-Host ''
    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
    exit 0
}

# ================================================================ INSTALL
# 1. Bun / Node.js then ccusage
$prev = Read-State; $bunAdded = [bool]($prev -and $prev.bun_added)
Label 1 'Bun / Node.js'
$runner = Find-Runner
if ($runner) { $rt = $(if ($runner -eq 'bunx') { 'Bun' } else { 'Node.js' }) }
else {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Fail 'neither Bun nor Node.js, and winget is missing: install Bun (https://bun.sh), then run this again.' }
    $p = Start-Process winget -ArgumentList 'install --id Oven-sh.Bun -e --silent --accept-source-agreements --accept-package-agreements' -WindowStyle Hidden -PassThru
    Wait-Spin $p 'installing Bun'
    Refresh-Path; $runner = Find-Runner
    if ($runner) { $bunAdded = $true; $rt = 'Bun installed' } else { Fail 'Bun installation failed: install Bun manually (https://bun.sh), then run this again.' }
}
try { $null = Invoke-WebRequest 'https://registry.npmjs.org/ccusage/20.1.2' -UseBasicParsing -TimeoutSec 15 } catch { Fail 'npm unreachable (proxy or network restriction?): ccusage cannot be downloaded.' }
$cacheBefore = @(Find-CcusageCache)
$exe = (Get-Command $runner).Source; if ($exe -like '*.ps1') { $exe = [IO.Path]::ChangeExtension($exe, 'cmd') }
$args1 = if ($runner -eq 'npx') { '--yes ccusage@20.1.2 --version' } else { 'ccusage@20.1.2 --version' }
$log = Join-Path $env:TEMP ('ccusage-prep-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.txt')
$p = Start-Process $exe -ArgumentList $args1 -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError ($log + '.err') -PassThru
$null = $p.Handle
Wait-Spin $p 'preparing ccusage'
$errTxt = ((Get-Content ($log + '.err') -ErrorAction SilentlyContinue) | Where-Object { $_.Trim() } | Select-Object -Last 1)
Remove-Item $log, ($log + '.err') -Force -ErrorAction SilentlyContinue
if ($p.ExitCode -ne 0) { Fail ('ccusage could not be prepared: ' + $errTxt) }
$cacheAdded = @(Find-CcusageCache | Where-Object { $cacheBefore -notcontains $_ }); if ($prev -and $prev.ccusage_cache_added) { $cacheAdded += @($prev.ccusage_cache_added) }
Done 'ok' ($rt + ' ' + $S.dot + ' ccusage 20.1.2')

# 2. host program
Label 2 'Host program'
New-Item -ItemType Directory -Force $Dir | Out-Null
$changed = $false
foreach ($f in 'host.ps1', 'host.cmd') {
    $txt = (Invoke-WebRequest "$Raw/$f" -UseBasicParsing -TimeoutSec 20).Content
    if ($txt -is [byte[]]) { $txt = [Text.Encoding]::UTF8.GetString($txt) }
    $txt = $txt.TrimStart([char]0xFEFF)
    $dst = Join-Path $Dir $f; $old = if (Test-Path $dst) { [IO.File]::ReadAllText($dst) } else { $null }
    if ($old -ne $txt) { [IO.File]::WriteAllText($dst, $txt, (New-Object System.Text.UTF8Encoding($f -like '*.ps1'))); $changed = $true }
}
[IO.File]::WriteAllText($StateFile, ([ordered]@{ date = (Get-Date).ToString('s'); bun_added = $bunAdded; ccusage_cache_added = @($cacheAdded | Select-Object -Unique) } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
Done 'ok' $(if ($changed) { 'installed' } else { 'up to date' })

# 3. browsers where the extension is installed (only those)
Label 3 'Browsers'
$roots = @(@('Brave', (Join-Path $env:LOCALAPPDATA 'BraveSoftware\Brave-Browser\User Data')), @('Chrome', (Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data')), @('Edge', (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data')), @('Vivaldi', (Join-Path $env:LOCALAPPDATA 'Vivaldi\User Data')), @('Chromium', (Join-Path $env:LOCALAPPDATA 'Chromium\User Data')), @('Opera', (Join-Path $env:APPDATA 'Opera Software')))
$ids = @{}
foreach ($r in $roots) {
    if (-not (Test-Path $r[1])) { continue }
    foreach ($pf in @(Get-ChildItem $r[1] -Recurse -Depth 2 -File -Include 'Secure Preferences', 'Preferences' -ErrorAction SilentlyContinue)) {
        try { $j = Get-Content $pf.FullName -Raw | ConvertFrom-Json } catch { continue }
        $set = $j.extensions.settings; if (-not $set) { continue }
        foreach ($e in $set.PSObject.Properties) {
            $path = [string]$e.Value.path; $isOurs = $false
            if ($path -and (Test-Path (Join-Path $path 'manifest.json'))) { try { $isOurs = ((Get-Content (Join-Path $path 'manifest.json') -Raw | ConvertFrom-Json).name -like 'Usage Monitor for Claude*') } catch { } }
            if ($isOurs -and $e.Name -match '^[a-p]{32}$') { $ids[$e.Name] = $r[0] }
        }
    }
}
$firefox = @(Get-ChildItem (Join-Path $env:APPDATA 'Mozilla\Firefox\Profiles') -Directory -ErrorAction SilentlyContinue | Where-Object { $j = Join-Path $_.FullName 'extensions.json'; (Test-Path $j) -and ((Get-Content $j -Raw) -match [regex]::Escape($FirefoxId)) }).Count -gt 0
$keyOf = @{ Brave = @('BraveSoftware\Brave-Browser', 'Google\Chrome'); Chrome = @('Google\Chrome'); Opera = @('Google\Chrome'); Edge = @('Microsoft\Edge'); Vivaldi = @('Vivaldi', 'Google\Chrome'); Chromium = @('Chromium') }
$want = @($ids.Values | Sort-Object -Unique | ForEach-Object { $keyOf[$_] } | Sort-Object -Unique | ForEach-Object { 'HKCU:\Software\' + $_ + '\NativeMessagingHosts' })
$cmd = Join-Path $Dir 'host.cmd'
if ($ids.Count) {
    $json = Join-Path $Dir 'host.json'
    $man = [ordered]@{ name = $Name; description = 'Usage Monitor for Claude: local Claude Code usage (ccusage), shown in the extension only'; path = $cmd; type = 'stdio'; allowed_origins = @($ids.Keys | Sort-Object | ForEach-Object { "chrome-extension://$_/" }) }
    [IO.File]::WriteAllText($json, ($man | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
    foreach ($k in $Keys) { if ($want -notcontains $k) { $p = Join-Path $k $Name; if (Test-Path $p) { Remove-Item $p -Force } } }
    foreach ($k in $want) { $p = Join-Path $k $Name; New-Item -Path $p -Force | Out-Null; Set-Item -Path $p -Value $json }
}
if ($firefox) {
    $fjson = Join-Path $Dir 'host-firefox.json'
    [IO.File]::WriteAllText($fjson, ([ordered]@{ name = $Name; description = 'Usage Monitor for Claude (Firefox)'; path = $cmd; type = 'stdio'; allowed_extensions = @($FirefoxId) } | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
    $p = Join-Path $FirefoxKey $Name; New-Item -Path $p -Force | Out-Null; Set-Item -Path $p -Value $fjson
} else { $p = Join-Path $FirefoxKey $Name; if (Test-Path $p) { Remove-Item $p -Force } }
$found = @($ids.Values | Sort-Object -Unique) + $(if ($firefox) { @('Firefox') } else { @() })
if ($ids.Count -or $firefox) { Done 'ok' ($found -join ', ') } else { Done 'todo' 'extension not found'; Note 'install the extension in your browser first (unzipped folder), then run this again' }

Rule
foreach ($n in $script:notes) { Write-Host ('  ' + $S.todo + ' ' + $n) -ForegroundColor Yellow }
Write-Host ('  ' + $S.ok + ' Done ' + $S.dot + ' extension ' + $S.arrow + ' Restart ' + $S.arrow + ' Settings ' + $S.arrow + ' Collect now') -ForegroundColor Green
Write-Host ''
Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
