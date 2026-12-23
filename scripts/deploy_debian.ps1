param(
  [string]$HostAddr = "suporte@10.10.98.94",
  [string]$RemoteDir = "/home/suporte/apps/ysp-pwa-api"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$ServerDir = Join-Path $RepoRoot "server"
$ArchivePath = Join-Path $env:TEMP "_deploy_ysp_pwa_api.tar.gz"

Write-Host "=== Deploy YSP_PWA Backend -> $HostAddr ($RemoteDir) ===" -ForegroundColor Cyan

# 1. Preparar pasta remota sem sudo e sem tocar no NSTI (/opt/painel-nsti)
$prepScript = @"
set -e
mkdir -p "$RemoteDir"
"@
$prepScript -replace "`r`n", "`n" | ssh -o BatchMode=yes $HostAddr "tr -d '\r' | bash -s"
if ($LASTEXITCODE -ne 0) { throw "Falha ao preparar pasta remota $RemoteDir" }

# 2. Empacotar somente o codigo necessario do servidor (sem node_modules, dist, tmp, .env, cookies.txt)
if (Test-Path $ArchivePath) { Remove-Item $ArchivePath -Force }
tar -czf $ArchivePath `
  -C $ServerDir `
  --exclude="node_modules" `
  --exclude="dist" `
  --exclude="tmp" `
  --exclude="bin" `
  --exclude=".env" `
  --exclude=".env.local" `
  --exclude="cookies.txt" `
  Dockerfile package.json package-lock.json tsconfig.json docker-compose.debian.yml src
if ($LASTEXITCODE -ne 0) { throw "Falha ao criar pacote tar.gz" }

# 3. Enviar pacote via SCP
scp -o BatchMode=yes $ArchivePath "${HostAddr}:/tmp/_deploy_ysp_pwa_api.tar.gz"
$scpExit = $LASTEXITCODE
Remove-Item $ArchivePath -Force -ErrorAction SilentlyContinue
if ($scpExit -ne 0) { throw "Falha ao enviar pacote via SCP" }

# 4. Extrair, compilar e subir container com limpeza segura de build cache
$deployScript = @"
set -e
tar -xzf /tmp/_deploy_ysp_pwa_api.tar.gz -C "$RemoteDir"
rm -f /tmp/_deploy_ysp_pwa_api.tar.gz
cd "$RemoteDir"
cp -f docker-compose.debian.yml docker-compose.yml
docker compose up -d --build
docker builder prune -f >/dev/null 2>&1 || true
docker compose ps
"@
$deployScript -replace "`r`n", "`n" | ssh -o BatchMode=yes $HostAddr "tr -d '\r' | bash -s"
if ($LASTEXITCODE -ne 0) { throw "Falha ao subir container no Debian" }

Write-Host "Deploy no Debian concluido com sucesso!" -ForegroundColor Green
