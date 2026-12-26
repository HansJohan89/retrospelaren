# Hemmet: tar emot magnetlänkar och .torrent-filer som skickas från telefonerna och lämnar över dem till qBittorrent,
# rapporterar hur långt nedladdningarna kommit och kan stänga av/starta qBittorrent på distans.
# Körs dolt i bakgrunden (startas när du loggar in). Styr qBittorrent via dess webbgränssnitt, bara från den här datorn.
param([switch]$FilDatum)
$ErrorActionPreference = "Stop"

# Hjälpläge: startas via Utforskaren (som har tillgång till hårddisken i nätverket) och läser filernas datum åt Plex-fixen
if ($FilDatum) {
    $in = Join-Path $PSScriptRoot "plex-filer.txt"; $out = Join-Path $PSScriptRoot "plex-fildatum.json"
    $d = @{}
    foreach ($f in [IO.File]::ReadAllLines($in, [Text.Encoding]::UTF8)) {
        if (-not $f) { continue }
        try { $fi = Get-Item -LiteralPath $f; $t = $fi.LastWriteTime; if ($fi.CreationTime -lt $t) { $t = $fi.CreationTime }; $d[$f] = [DateTimeOffset]::new($t).ToUnixTimeSeconds() } catch { $d[$f] = 0 }
    }
    [IO.File]::WriteAllText($out, ($d | ConvertTo-Json -Compress), [Text.Encoding]::UTF8)
    exit
}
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

# ---- Plex (servern på den här datorn) ----
function Plex-Token {
    try { return (Get-ItemProperty -Path 'HKCU:\Software\Plex, Inc.\Plex Media Server' -Name PlexOnlineToken -ErrorAction Stop).PlexOnlineToken } catch { return "" }
}
function Plex-Get($path) {
    $tok = Plex-Token; if (-not $tok) { return $null }
    $sep = if ($path.Contains("?")) { "&" } else { "?" }
    $c = (Invoke-WebRequest -Uri ("http://127.0.0.1:32400" + $path + $sep + "X-Plex-Token=" + $tok) -UseBasicParsing -TimeoutSec 8).Content
    if ([string]::IsNullOrWhiteSpace($c)) { return $null }
    return [xml]$c
}
# Säg åt Plex att leta efter det nya direkt (bara i rätt bibliotek och mapp), så att det syns utan att vänta på den automatiska sökningen
function Plex-Scan($savePath, $name) {
    if (-not (Plex-Token)) { Log "Plex: hittar ingen token, kan inte uppdatera"; return }
    $x = Plex-Get "/library/sections"; if (-not $x) { return }
    $sp = ([string]$savePath).TrimEnd('\', '/').ToLower()
    $hit = $null
    foreach ($d in $x.MediaContainer.Directory) {
        foreach ($l in $d.Location) { $lp = ([string]$l.path).TrimEnd('\', '/').ToLower(); if ($sp -and ($sp -eq $lp -or $sp.StartsWith($lp + "\") -or $lp.StartsWith($sp + "\"))) { $hit = $d } }
    }
    if ($hit) {
        $p = if ($name) { Join-Path $savePath $name } else { $savePath }
        Plex-Get ("/library/sections/" + $hit.key + "/refresh?path=" + [uri]::EscapeDataString($p)) | Out-Null
        Log ("Plex: letar efter nytt i " + $hit.title)
    } else {
        $type = if ($sp -match "serie|tv|show") { "show" } else { "movie" }
        foreach ($d in $x.MediaContainer.Directory) { if ($d.type -eq $type) { Plex-Get ("/library/sections/" + $d.key + "/refresh") | Out-Null; Log ("Plex: uppdaterar " + $d.title) } }
    }
}
function Plex-Put($path) {
    $tok = Plex-Token; if (-not $tok) { throw "ingen Plex-token" }
    $sep = if ($path.Contains("?")) { "&" } else { "?" }
    Invoke-WebRequest -Uri ("http://127.0.0.1:32400" + $path + $sep + "X-Plex-Token=" + $tok) -Method Put -UseBasicParsing -TimeoutSec 10 | Out-Null
}
# Engångsfix (bett om 2026-12-26):
#  1) Stäng av "Töm papperskorgen automatiskt efter varje skanning", så att filmer som tillfälligt saknas
#     (hårddisken borta) bara blir otillgängliga i stället för att tas bort och läggas till igen som nya.
#  2) Filmerna som lades till på nytt 2026-11-08 får tillbaka ett riktigt "Tillagd": filens datum på hårddisken.
#     Filernas datum läses av hjälpläget ovan, som startas via Utforskaren (det här programmet når inte alltid hårddisken).
$script:plexFixFile = Join-Path $PSScriptRoot "plex-datum-fixat.txt"
$script:plexTrashOff = $false; $script:plexAsked = $null
function Plex-Fix {
    if (Test-Path $script:plexFixFile) { return }
    if (-not (Plex-Token)) { Log "Plex-fix: hittar ingen Plex-token"; return }
    if (-not $script:plexTrashOff) {
        Plex-Put "/:/prefs?autoEmptyTrash=0"
        Log "Plex: tömmer inte längre papperskorgen automatiskt efter skanning"
        $script:plexTrashOff = $true
    }
    $x = Plex-Get "/library/sections"; if (-not $x) { Log "Plex-fix: Plex svarar inte"; return }
    $from = [DateTimeOffset]::new([datetime]"2026-11-08 00:00").ToUnixTimeSeconds(); $to = $from + 86400 + 7200
    $list = @()
    foreach ($d in @($x.MediaContainer.Directory | Where-Object { $_.type -eq "movie" })) {
        $all = Plex-Get ("/library/sections/" + $d.key + "/all?type=1")
        foreach ($v in @($all.MediaContainer.Video)) {
            $at = [long]$v.addedAt
            if ($at -lt $from -or $at -gt $to) { continue }
            $file = [string](@(@($v.Media)[0].Part)[0].file)
            if ($file) { $list += @{ key = $d.key; id = $v.ratingKey; at = $at; file = $file } }
        }
    }
    if (-not $list.Count) { Log "Plex-fix: inga filmer med Tillagd 2026-11-08 kvar"; Set-Content -Path $script:plexFixFile -Value "inget att rätta" -Encoding UTF8; return }
    $jf = Join-Path $PSScriptRoot "plex-fildatum.json"
    if (-not (Test-Path $jf)) {
        if ($script:plexAsked -and ((Get-Date) - $script:plexAsked).TotalMinutes -lt 20) { return }
        [IO.File]::WriteAllLines((Join-Path $PSScriptRoot "plex-filer.txt"), [string[]]($list | ForEach-Object { $_.file }), [Text.Encoding]::UTF8)
        $vbs = Join-Path $PSScriptRoot "plex-fildatum.vbs"
        $cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""' + (Join-Path $PSScriptRoot "torrent-agent.ps1") + '"" -FilDatum'
        [IO.File]::WriteAllText($vbs, ('CreateObject("WScript.Shell").Run "' + $cmd + '", 0, False'), [Text.Encoding]::ASCII)
        Start-Process -FilePath "explorer.exe" -ArgumentList ('"' + $vbs + '"')
        $script:plexAsked = Get-Date
        Log ("Plex-fix: läser datum på " + $list.Count + " filer på hårddisken")
        return
    }
    $dates = Get-Content -Raw $jf -Encoding UTF8 | ConvertFrom-Json
    $fixed = 0; $skip = 0; $miss = 0
    foreach ($it in $list) {
        $u = [long]($dates.($it.file))
        if (-not $u) { $miss++; continue }
        if ($u -ge $it.at) { $skip++; continue }                                 # filen är inte äldre - inget att vinna
        try { Plex-Put ("/library/sections/" + $it.key + "/all?type=1&id=" + $it.id + "&addedAt.value=" + $u + "&addedAt.locked=1"); $fixed++ } catch { $skip++ }
    }
    Remove-Item $jf -Force -ErrorAction SilentlyContinue
    if ($miss -gt $list.Count / 2) { Log ("Plex-fix: nådde inte " + $miss + " av filerna - försöker igen senare"); $script:plexAsked = Get-Date; return }
    Log ("Plex: rättade Tillagd-datum på " + $fixed + " filmer (" + $skip + " var inte äldre, " + $miss + " hittades inte)")
    Set-Content -Path $script:plexFixFile -Value ((Get-Date -Format "yyyy-MM-dd HH:mm") + " rättade " + $fixed + ", inte äldre " + $skip + ", hittades inte " + $miss) -Encoding UTF8
}

function Plex-Playing {
    try { $x = Plex-Get "/status/sessions"; if ($x) { return [int]$x.MediaContainer.size -gt 0 } } catch {}
    return $false
}
# Medan något spelas i Plex: qBittorrents sänkta hastighet (alternativa gränser), så att strömningen inte hackar
$script:weSlowed = $false
function Speed-Mode {
    try { return [string](Invoke-WebRequest -Uri ((Api) + "/transfer/speedLimitsMode") -UseBasicParsing -TimeoutSec 5).Content -eq "1" } catch { return $false }
}
function Ensure-AltLimits {
    try {
        $p = Invoke-RestMethod -Uri ((Api) + "/app/preferences") -TimeoutSec 5
        if ([int]$p.alt_dl_limit -le 20480) {
            $j = '{"alt_dl_limit":1048576,"alt_up_limit":51200}'
            Invoke-WebRequest -Uri ((Api) + "/app/setPreferences") -Method Post -Body ("json=" + [uri]::EscapeDataString($j)) -ContentType "application/x-www-form-urlencoded" -UseBasicParsing -TimeoutSec 5 | Out-Null
            Log "sänkt hastighet satt till 1 MB/s ner och 50 kB/s upp"
        }
    } catch {}
}
function Stream-Guard {
    if (-not (Qb-Running) -or -not (Api-Ok)) { $script:weSlowed = $false; return }
    $playing = Plex-Playing; $slow = Speed-Mode
    if ($playing -and -not $slow) {
        Ensure-AltLimits
        Invoke-WebRequest -Uri ((Api) + "/transfer/toggleSpeedLimitsMode") -Method Post -UseBasicParsing -TimeoutSec 5 | Out-Null
        $script:weSlowed = $true; Log "Plex spelar: qBittorrent går långsamt"
    } elseif (-not $playing -and $slow -and $script:weSlowed) {
        Invoke-WebRequest -Uri ((Api) + "/transfer/toggleSpeedLimitsMode") -Method Post -UseBasicParsing -TimeoutSec 5 | Out-Null
        $script:weSlowed = $false; Log "Plex spelar inte längre: full fart igen"
    }
}

# nedladdningar som Plex redan har fått veta om (sparas mellan omstarter)
$scannedFile = Join-Path $PSScriptRoot "plex-klara.txt"
$script:scanned = @{}
if (Test-Path $scannedFile) { Get-Content $scannedFile | ForEach-Object { if ($_) { $script:scanned[$_] = $true } } }

# Träff från en sökmotor vars länk är en sida (inte en torrent): qBittorrent låter sökmotorn själv hämta den,
# sedan flyttas den nya torrenten till rätt mapp och märks som vanligt
function Add-ViaPlugin($it) {
    $before = @{}; foreach ($t in @(Qb-Call "/torrents/info" | ForEach-Object { $_ })) { $before[[string]$t.hash] = 1 }
    Qb-Call "/search/downloadTorrent" ([ordered]@{ torrentUrl = $it.magnet; pluginName = $it.engine }) | Out-Null
    for ($i = 0; $i -lt 45; $i++) {
        Start-Sleep -Seconds 1
        $new = @(Qb-Call "/torrents/info?sort=added_on&reverse=true&limit=10" | ForEach-Object { $_ } | Where-Object { -not $before.ContainsKey([string]$_.hash) })
        if ($new.Count) {
            $h = [string]$new[0].hash
            if ($it.save_path) { Qb-Call "/torrents/setLocation" ([ordered]@{ hashes = $h; location = $it.save_path }) | Out-Null }
            Qb-Call "/torrents/addTags" ([ordered]@{ hashes = $h; tags = ("hemmet,h-" + $it.id) }) | Out-Null
            # efter flytten blir den annars stående ("avstannad") tills man trycker tvångsstart: vänta ut flytten, sätt igång och fråga efter delare igen
            for ($j = 0; $j -lt 20; $j++) { $st = [string](@(Qb-Call ("/torrents/info?hashes=" + $h))[0].state); if ($st -ne "moving") { break }; Start-Sleep -Milliseconds 500 }
            foreach ($p in @("start", "resume")) { try { Qb-Call ("/torrents/" + $p) @{ hashes = $h } | Out-Null; break } catch {} }
            try { Qb-Call "/torrents/reannounce" @{ hashes = $h } | Out-Null } catch {}
            Start-Sleep -Seconds 20
            $st = [string](@(Qb-Call ("/torrents/info?hashes=" + $h))[0].state)
            if ($st -match "^(stalledDL|metaDL|stoppedDL|pausedDL|queuedDL)$") {
                Qb-Call "/torrents/setForceStart" ([ordered]@{ hashes = $h; value = "true" }) | Out-Null
                Log ("satte igång med tvång (stod som " + $st + ")")
            }
            return
        }
    }
    throw "qBittorrent kunde inte hämta den från " + $it.engine
}

function Add-Torrent($it) {
    if (-not (Start-Qb)) { throw "qBittorrent svarar inte" }
    if ($it.engine -and ([string]$it.magnet).StartsWith("http")) { Add-ViaPlugin $it; return }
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

# Sökning med qBittorrents egen sökfunktion (de sök-tillägg som är installerade och påslagna i qBittorrent)
# Anrop till qBittorrent med curl.exe (samma som när torrents läggs till) - ger tolkad JSON, kastar vid fel
function Qb-Call($path, $form) {
    $tmp = Join-Path $env:TEMP "hemmet-qb.json"
    # qBittorrent sparar sökningar per inloggningssession (kaka), så samma kaka måste skickas med varje gång
    $jar = Join-Path $env:TEMP "hemmet-qb-kaka.txt"
    $a = @("-s", "-S", "--max-time", "15", "-b", $jar, "-c", $jar, "-o", $tmp, "-w", "%{http_code}")
    if ($form) {   # bara ASCII på kommandoraden, så å/ä/ö kommer fram rätt
        $a += @("--data", (($form.Keys | ForEach-Object { $_ + "=" + [uri]::EscapeDataString([string]$form[$_]) }) -join "&"))
    }
    $a += ((Api) + $path)
    if (Test-Path $tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
    $code = (& curl.exe @a 2>$null | Out-String).Trim()
    $txt = ""; if (Test-Path $tmp) { $txt = [IO.File]::ReadAllText($tmp, [Text.Encoding]::UTF8) }
    if ($code -ne "200") { throw ("qBittorrent " + $path.Split("?")[0] + " gav " + $code + " " + $txt.Substring(0, [Math]::Min(120, $txt.Length))) }
    if (-not $txt.Trim()) { return $null }
    return ($txt | ConvertFrom-Json)
}

function Do-Search($sr) {
    $res = @(); $err = ""; $step = ""
    try {
        $step = "start"
        if (-not (Start-Qb)) { throw "qBittorrent svarar inte" }
        # bara rörligt: en sökning per kategori (film, tv, anime) samtidigt, sedan ihopslaget
        $cats = if (@("movies", "tv", "anime") -contains [string]$sr.cat) { @([string]$sr.cat) } else { @("movies", "tv", "anime") }
        $ids = @()
        foreach ($c in $cats) {
            $st = Qb-Call "/search/start" ([ordered]@{ pattern = $sr.q; plugins = "enabled"; category = $c })
            if ($st.id -ne $null) { $ids += [string]$st.id }
        }
        if (-not $ids.Count) { throw "inget sök-id från qBittorrent" }
        $step = "status"
        for ($i = 0; $i -lt 40; $i++) {
            Start-Sleep -Milliseconds 700
            $running = 0; $total = 0
            foreach ($sid in $ids) { $one = @(Qb-Call ("/search/status?id=" + $sid))[0]; if ($one.status -ne "Stopped") { $running++ }; $total += [int]$one.total }
            if (-not $running) { break }
            if ($i -ge 14 -and $total -ge 60) { break }      # tillräckligt många träffar
        }
        $step = "results"
        $rows = @(); $seen = @{}
        foreach ($sid in $ids) {
            $rr = Qb-Call ("/search/results?id=" + $sid + "&limit=200")
            foreach ($x in $rr.results) { $u = [string]$x.fileUrl; if ($u -and -not $seen.ContainsKey($u)) { $seen[$u] = 1; $rows += $x } }
            try { Qb-Call "/search/delete" @{ id = $sid } | Out-Null } catch {}
        }
        $r = @{ results = $rows }
        $step = "efter"
        foreach ($x in $r.results) {
            if ([string]$x.fileName -like "Jackett:*" -or -not $x.fileUrl) { continue }   # felrader från insticksmoduler
            $site = ""; try { $site = ([uri]$x.siteUrl).Host } catch {}
            $res += @{ name = $x.fileName; size = $x.fileSize; seeds = $x.nbSeeders; site = $site; link = $x.fileUrl; engine = [string]$x.engineName }
        }
        # Ordning: flest av sökorden i namnet först, sedan flest delare
        $words = @(([string]$sr.q).ToLower() -split '[\s._\-]+' | Where-Object { $_ } | Select-Object -Unique)
        foreach ($x in $res) {
            $nm = ' ' + ((([string]$x.name).ToLower()) -replace '[._\-\[\]\(\)]+', ' ') + ' '
            $x.hits = @($words | Where-Object { $nm.Contains($_) }).Count
        }
        $res = @($res | Sort-Object -Property @{ Expression = { [int]$_.hits }; Descending = $true }, @{ Expression = { [int]$_.seeds }; Descending = $true } | Select-Object -First 60)
        if (-not $res.Count) {
            $step = "plugins"
            $pl = @(Qb-Call "/search/plugins" | ForEach-Object { $_ } | Where-Object { $_.enabled })
            if (-not $pl.Count) { $err = "Inga sökmotorer är installerade i qBittorrent (Sök > Sökinsticksmoduler)" }
        }
        Log ("sökning: " + $sr.q + " (" + $res.Count + " träffar)")
    } catch { $err = $_.Exception.Message; Log ("sökning misslyckades (" + $step + "): " + $err) }
    $b = @{ id = $sr.id; results = $res; err = $err } | ConvertTo-Json -Depth 4 -Compress
    Invoke-RestMethod -Uri "$base/api/search/result" -Method Post -Headers $hdr -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($b)) -TimeoutSec 20 | Out-Null
}

function Report-Progress {
    try {
        $list = Invoke-RestMethod -Uri ((Api) + "/torrents/info?tag=hemmet") -TimeoutSec 6
        $items = @()
        foreach ($t in $list) {
            $m = [regex]::Match([string]$t.tags, 'h-([0-9a-f]+)')
            if ($m.Success) {
                $id = $m.Groups[1].Value
                $items += @{ id = $id; progress = $t.progress; eta = $t.eta; speed = $t.dlspeed; state = $t.state; size = $t.size; name = $t.name }
                if ([double]$t.progress -ge 1 -and -not $script:scanned[$id]) {
                    $script:scanned[$id] = $true; Add-Content -Path $scannedFile -Value $id
                    Log ("klar: " + $t.name)
                    try { Plex-Scan $t.save_path $t.name } catch { Log ("Plex: " + $_.Exception.Message) }
                }
            }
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
    $r = $null
    try {
        $state = if (Qb-Running) { "on" } else { "off" }
        $slowQ = if ($script:weSlowed) { "&slow=1" } else { "" }
        $r = Invoke-RestMethod -Uri "$base/api/torrent/next?v=2&qb=$state$slowQ" -Headers $hdr -TimeoutSec 25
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
        foreach ($sr in $r.searches) { Do-Search $sr }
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
        if ($n % 3 -eq 0) { try { Stream-Guard } catch {} }
        if ($n % 12 -eq 2) { try { Plex-Fix } catch { Log ("Plex-fix: " + $_.Exception.Message) } }
    } catch {
        # inget nät eller servern startar om: försök igen om en stund
    }
    # någon söker eller väntar på något: fråga oftare, annars var femte sekund
    if ($r -and $r.hurry) { Start-Sleep -Milliseconds 1500 } else { Start-Sleep -Seconds 5 }
}
