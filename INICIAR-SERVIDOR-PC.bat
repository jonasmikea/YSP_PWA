@echo off
chcp 65001 >nul
title YSP PWA Server — Modo PC Local (Cloudflare Tunnel)
cd /d "%~dp0server"

echo ============================================================
echo    YSP PWA Server v1.0.0 — Backend para iPhone (PC Local)
echo ============================================================
echo.

if not exist "node_modules" (
  echo [1/3] Instalando dependencias do servidor...
  call npm install
)

echo [2/3] Compilando servidor TypeScript...
call npm run build
if errorlevel 1 (
  echo Erro na compilacao!
  pause
  exit /b 1
)

set PORT=8787
set ALLOWED_ORIGINS=https://jonasmikea.github.io,http://localhost:5173,http://127.0.0.1:5173

where cloudflared >nul 2>&1
if %errorlevel%==0 (
  echo [3/3] Iniciando servidor na porta 8787 + Cloudflare Tunnel HTTPS...
  echo Copie a URL https://xxxx.trycloudflare.com que aparecer abaixo e cole em Ajustes do YSP no iPhone!
  echo.
  start "YSP API (8787)" cmd /k "cd /d %~dp0server && set ALLOWED_ORIGINS=%ALLOWED_ORIGINS% && node dist/index.js"
  cloudflared tunnel --url http://localhost:8787
) else (
  echo [3/3] Iniciando servidor local em http://localhost:8787 ...
  echo Dica: instale 'winget install Cloudflare.cloudflared' para expor em HTTPS gratis para seu iPhone fora de casa.
  echo.
  node dist/index.js
)
pause
