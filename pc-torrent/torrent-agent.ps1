# Hemmet: tar emot magnetlänkar och .torrent-filer som du skickar från telefonen
# och lämnar över dem till qBittorrent. Körs dolt i bakgrunden (startas när du loggar in).
$ErrorActionPreference = "Stop"
$cfg  = Get-Content -Raw (Join-Path $PSScriptRoot "torrent-config.json") | ConvertFrom-Json
$base = $cfg.base.TrimEnd("/")
$hdr  = @{ "X-Hemmet-Key" = $cfg.key }
$log  = Join-Path $PSScriptRoot "torrent-logg.txt"
function Log($t) { Add-Content -Path $log -Value ((Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "  " + $t) -Encoding UTF8 }

function Find-Qb {
    $c = @()
    if ($cfg.qbittorrent) { $c += $cfg.qbittorrent }
    $c += (Join-Path $env:ProgramFiles "qBittorrent\qbittorrent.exe")
    if (${env:ProgramFiles(x86)}) { $c += (Join-Path ${env:ProgramFiles(x86)} "qBittorrent\qbittorrent.exe") }
    $c += (Join-Path $env:LOCALAPPDATA "Programs\qBittorrent\qbittorrent.exe")
    foreach ($p in $c) { if ($p -and (Test-Path $p)) { return $p } }
    return $null
}

# bara en igång åt gången (om installera.bat körs igen)
$mtx = New-Object System.Threading.Mutex($false, "Global\HemmetTorrentAgent")
if (-not $mtx.WaitOne(0)) { exit }
Log "startar"
while ($true) {
    try {
        $r = Invoke-RestMethod -Uri "$base/api/torrent/next" -Headers $hdr -TimeoutSec 25
        foreach ($it in $r.items) {
            $ok = $true; $err = ""
            try {
                $qb = Find-Qb
                if (-not $qb) { throw "qBittorrent hittades inte på datorn" }
                if ($it.magnet) {
                    Start-Process -FilePath $qb -ArgumentList @("--skip-dialog=true", ('"' + $it.magnet + '"'))
                } else {
                    $f = Join-Path $env:TEMP ("hemmet-" + $it.id + ".torrent")
                    [IO.File]::WriteAllBytes($f, [Convert]::FromBase64String($it.torrent))
                    Start-Process -FilePath $qb -ArgumentList @("--skip-dialog=true", ('"' + $f + '"'))
                }
                Log ("lade till: " + $it.name)
            } catch { $ok = $false; $err = $_.Exception.Message; Log ("fel: " + $err) }
            $body = @{ id = $it.id; ok = $ok; err = $err } | ConvertTo-Json -Compress
            Invoke-RestMethod -Uri "$base/api/torrent/done" -Method Post -Headers $hdr -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 25 | Out-Null
        }
    } catch {
        # inget nät eller servern startar om: försök igen om en stund
    }
    Start-Sleep -Seconds 8
}
