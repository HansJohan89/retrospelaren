@echo off
chcp 65001 >nul
rem Hemmet: torrentlänkar från telefonen till qBittorrent på den här datorn.
rem Dubbelklicka en gång. Startar nu och varje gång du loggar in.
set DIR=%~dp0
schtasks /Create /TN "Hemmet torrent" /TR "wscript.exe \"%DIR%starta-dolt.vbs\"" /SC ONLOGON /RL LIMITED /F >nul
if errorlevel 1 (
  echo Kunde inte lägga in uppgiften i Schemaläggaren.
  pause
  exit /b 1
)
rem stoppa en gammal version som redan går, och starta den nya
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*torrent-agent.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>&1
wscript.exe "%DIR%starta-dolt.vbs"
echo.
echo Klart! Datorn tar nu emot torrentlänkar från telefonen.
echo (Den startar av sig själv när du loggar in. Logg: torrent-logg.txt i den här mappen.)
echo.
pause
