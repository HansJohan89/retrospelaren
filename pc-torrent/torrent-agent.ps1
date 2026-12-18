# Hemmet: tar emot magnetlänkar och .torrent-filer som skickas från telefonerna och lämnar över dem till qBittorrent,
# rapporterar hur långt nedladdningarna kommit och kan stänga av/starta qBittorrent på distans.
# Körs dolt i bakgrunden (startas när du loggar in). Styr qBittorrent via dess webbgränssnitt, bara från den här datorn.
$ErrorActionPreference = "Stop"
$cfg  = Get-Content -Raw (Join-Path $PSScriptRoot "torrent-config.json") | ConvertFrom-Json
$base = $cfg.base.TrimEnd("/")
$hdr  = @{ "X-Hemmet-Key" = $cfg.key }
$log  = Join-Path $PSScriptRoot "torrent-logg.txt"
$ini  = Join-Path $env:APPDATA "qBittorrent\qBittorrent.ini"
function Log($t) { Add-Content -Path $log -Value ((Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "  " + $t) -Encoding UTF8 }

# bara en igång åt gången
$mtx = New-Object System.Threading.Mutex($false, "Global\HemmetTorrentAgent")
if (-not $mtx.WaitOne(0)) { exit }

function Find-Qb {
    $c = @()
    if ($cfg.qbittorrent) { $c += $cfg.qbittorrent }
    $c += (Join-Path $env:ProgramFiles "qBittorrent\qbittorrent.exe")
    if (${env:ProgramFiles(x86)}) { $c += (Join-Path ${env:ProgramFiles(x86)} "qBittorrent\qbittorrent.exe") }
    $c += (Join-Path $env:LOCALAPPDATA "Programs\qBittorrent\qbittorrent.exe")
    foreach ($p in $c) { if ($p -and (Test-Path $p)) { return $p } }
    return $null
}
$qb = Find-Qb

function Ini-Text { if (Test-Path $ini) { return [IO.File]::ReadAllText($ini) } else { return "" } }
function Port {
    $m = [regex]::Match((Ini-Text), '(?m)^WebUI\\Port=(\d+)')
    if ($m.Success) { return $m.Groups[1].Value } else { return "8080" }
}
function Api { return "http://127.0.0.1:" + (Port) + "/api/v2" }
function Qb-Running { return [bool](Get-Process -Name qbittorrent -ErrorAction SilentlyContinue) }
function Api-Ok {
    try { $r = Invoke-WebRequest -Uri ((Api) + "/app/version") -UseBasicParsing -TimeoutSec 4; return $r.StatusCode -eq 200 } catch { return $false }
}
function Wait-Gone { for ($i = 0; $i -lt 60 -and (Qb-Running); $i++) { Start-Sleep -Milliseconds 500 } }

# Webbgränssnittet på, och utan inloggning för program på den här datorn (127.0.0.1).
# qBittorrent skriver över inställningsfilen när det stängs, så det måste vara stängt medan den ändras (görs en gång).
function Ensure-Api {
    $t = Ini-Text
    if ($t -match '(?m)^WebUI\\LocalHostAuth=false' -and $t -match '(?m)^WebUI\\Enabled=true') { return }
    if (-not (Test-Path $ini)) { return }
    Log "ställer in qBittorrent: webbgränssnittet utan inloggning från den här datorn"
    $was = Qb-Running
    if ($was) { Stop-Process -Name qbittorrent -ErrorAction SilentlyContinue; Start-Sleep 3; if (Qb-Running) { Stop-Process -Name qbittorrent -Force -ErrorAction SilentlyContinue }; Wait-Gone }
    $t = Ini-Text
    foreach ($kv in @(@('WebUI\\LocalHostAuth', 'WebUI\LocalHostAuth=false'), @('WebUI\\Enabled', 'WebUI\Enabled=true'))) {
        if ($t -match ('(?m)^' + $kv[0] + '=')) { $t = [regex]::Replace($t, ('(?m)^' + $kv[0] + '=[^\r\n]*'), $kv[1]) }
        elseif ($t -match '(?m)^\[Preferences\]') { $t = ([regex]'(?m)^\[Preferences\][^\r\n]*').Replace($t, ("[Preferences]`r`n" + $kv[1]), 1) }
        else { $t += "`r`n[Preferences]`r`n" + $kv[1] + "`r`n" }
    }
    [IO.File]::WriteAllText($ini, $t, (New-Object System.Text.UTF8Encoding($false)))
    if ($was) { Start-Qb | Out-Null }
}

# qBittorrent startas alltid via Utforskaren (som om du dubbelklickat), så att det når NAS:en
function Start-Qb {
    if (-not $qb) { throw "qBittorrent hittades inte på datorn" }
    if (-not (Qb-Running)) { Start-Process -FilePath "explorer.exe" -ArgumentList ('"' + $qb + '"'); Log "startar qBittorrent" }
    for ($i = 0; $i -lt 60; $i++) { if (Api-Ok) { return $true }; Start-Sleep -Milliseconds 500 }
    return $false
}
function Stop-Qb {
    if (-not (Qb-Running)) { return }
    try { Invoke-WebRequest -Uri ((Api) + "/app/shutdown") -Method Post -UseBasicParsing -TimeoutSec 6 | Out-Null } catch {}
    Wait-Gone
    if (Qb-Running) { Stop-Process -Name qbittorrent -Force -ErrorAction SilentlyContinue }
    Log "stängde av qBittorrent"
}
function All-Torrents($action) {
    # qBittorrent 5 heter det stop/start, äldre pause/resume
    $pairs = @{ pause = @("stop", "pause"); resume = @("start", "resume") }[$action]
    foreach ($p in $pairs) {
        try { Invoke-WebRequest -Uri ((Api) + "/torrents/" + $p) -Method Post -Body "hashes=all" -ContentType "application/x-www-form-urlencoded" -UseBasicParsing -TimeoutSec 6 | Out-Null; Log ($action + " alla"); return } catch {}
    }
}

function Add-Torrent($it) {
    if (-not (Start-Qb)) { throw "qBittorrent svarar inte" }
    $a = @("-s", "-o", "NUL", "-w", "%{http_code}")
    if ($it.magnet) { $a += @("--form-string", ("urls=" + $it.magnet)) }
    else {
        $f = Join-Path $env:TEMP ("hemmet-" + $it.id + ".torrent")
        [IO.File]::WriteAllBytes($f, [Convert]::FromBase64String($it.torrent))
        $a += @("-F", ("torrents=@" + $f + ";type=application/x-bittorrent"))
    }
    if ($it.save_path) { $a += @("--form-string", ("savepath=" + $it.save_path)) }
    $a += @("--form-string", ("tags=hemmet,h-" + $it.id), ((Api) + "/torrents/add"))
    $code = & curl.exe @a
    if ($code -ne "200") { throw ("qBittorrent tog inte emot den (" + $code + ")") }
}

function Report-Progress {
    try {
        $list = Invoke-RestMethod -Uri ((Api) + "/torrents/info?tag=hemmet") -TimeoutSec 6
        $items = @()
        foreach ($t in $list) {
            $m = [regex]::Match([string]$t.tags, 'h-([0-9a-f]+)')
            if ($m.Success) { $items += @{ id = $m.Groups[1].Value; progress = $t.progress; eta = $t.eta; speed = $t.dlspeed; state = $t.state; size = $t.size; name = $t.name } }
        }
        if ($items.Count) {
            $body = @{ items = $items } | ConvertTo-Json -Depth 4 -Compress
            Invoke-RestMethod -Uri "$base/api/torrent/progress" -Method Post -Headers $hdr -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 15 | Out-Null
        }
    } catch {}
}

Log "startar"
try { Ensure-Api } catch { Log ("kunde inte ställa in qBittorrent: " + $_.Exception.Message) }
$n = 0
while ($true) {
    try {
        $state = if (Qb-Running) { "on" } else { "off" }
        $r = Invoke-RestMethod -Uri "$base/api/torrent/next?qb=$state" -Headers $hdr -TimeoutSec 25
        foreach ($c in $r.cmds) {
            try {
                switch ($c.cmd) {
                    "stop"   { Stop-Qb }
                    "start"  { Start-Qb | Out-Null }
                    "pause"  { if (Qb-Running) { All-Torrents "pause" } }
                    "resume" { if (Start-Qb) { All-Torrents "resume" } }
                }
            } catch { Log ("fel (" + $c.cmd + "): " + $_.Exception.Message) }
        }
        foreach ($it in $r.items) {
            $ok = $true; $err = ""
            try { Add-Torrent $it; Log ("lade till: " + $it.name + $(if ($it.save_path) { " -> " + $it.save_path } else { "" })) }
            catch { $ok = $false; $err = $_.Exception.Message; Log ("fel: " + $err) }
            $body = @{ id = $it.id; ok = $ok; err = $err } | ConvertTo-Json -Compress
            Invoke-RestMethod -Uri "$base/api/torrent/done" -Method Post -Headers $hdr -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 25 | Out-Null
        }
        $n++
        if (($n % 2 -eq 0) -and (Qb-Running)) {
            if (-not (Api-Ok)) { Ensure-Api }
            Report-Progress
        }
    } catch {
        # inget nät eller servern startar om: försök igen om en stund
    }
    Start-Sleep -Seconds 5
}
