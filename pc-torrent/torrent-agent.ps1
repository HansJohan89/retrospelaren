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
                # qBittorrent ska alltid köras som ett vanligt program i din inloggning (annars når det inte NAS:en:
                # "En angiven inloggningssession finns inte"). Är det inte igång startas det via Utforskaren och
                # länken lämnas sedan över till det; programmet startas aldrig direkt härifrån.
                if (-not (Get-Process -Name qbittorrent -ErrorAction SilentlyContinue)) {
                    Start-Process -FilePath "explorer.exe" -ArgumentList ('"' + $qb + '"')
                    for ($w = 0; $w -lt 30 -and -not (Get-Process -Name qbittorrent -ErrorAction SilentlyContinue); $w++) { Start-Sleep -Milliseconds 500 }
                    Start-Sleep -Seconds 6
                }
                $qa = @("--skip-dialog=true")
                # mappen som valdes i telefonen (t.ex. Film eller Serier på NAS:en)
                if ($it.save_path) { $qa += ('"--save-path=' + $it.save_path + '"') }
                if ($it.magnet) {
                    $qa += ('"' + $it.magnet + '"')
                } else {
                    $f = Join-Path $env:TEMP ("hemmet-" + $it.id + ".torrent")
                    [IO.File]::WriteAllBytes($f, [Convert]::FromBase64String($it.torrent))
                    $qa += ('"' + $f + '"')
                }
                Start-Process -FilePath $qb -ArgumentList $qa
                Log ("lade till: " + $it.name + $(if ($it.save_path) { " -> " + $it.save_path } else { "" }))
            } catch { $ok = $false; $err = $_.Exception.Message; Log ("fel: " + $err) }
            $body = @{ id = $it.id; ok = $ok; err = $err } | ConvertTo-Json -Compress
            Invoke-RestMethod -Uri "$base/api/torrent/done" -Method Post -Headers $hdr -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 25 | Out-Null
        }
    } catch {
        # inget nät eller servern startar om: försök igen om en stund
    }
    Start-Sleep -Seconds 8
}
