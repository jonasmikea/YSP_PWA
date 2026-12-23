# YSP — You Save Play (iPhone / Web PWA)

Versão **Web App instalável (PWA)** do **YSP — You Save Play**, desenhada para rodar no **Safari do iPhone (iOS)** e em qualquer navegador moderno, com visual **Obsidian Cinema + Crimson Coral** e backend portátil em Node.js + `yt-dlp` + `FFmpeg`.

- **Web App (GitHub Pages):** https://jonasmikea.github.io/YSP_PWA/
- **Ecossistema:** [Projetos DEV-JM](https://jonasmikea.github.io/Projetos_DEV_JM/) · [Site oficial YSP](https://jonasmikea.github.io/PROJETO_YSP/)

## Arquitetura
- `web/` — Frontend estático React + Vite + TypeScript + PWA (`manifest.webmanifest`, ícones iOS, Service Worker, suporte a `?url=` para Atalho iOS).
- `server/` — API REST portátil (Express + TypeScript + `yt-dlp` + `FFmpeg` + `SpotifyResolver` + rate-limit por IP + empacotamento `.zip` para playlists + limpeza automática de temporários).

## Como rodar o backend (2 opções)

### Opção 1 — Na nuvem 24h (Docker — Render / Railway / Fly.io)
O repositório já inclui `server/Dockerfile` e `render.yaml` na raiz:
1. Conecte `jonasmikea/YSP_PWA` no Render (Blueprint), Railway ou Fly.io.
2. Copie a URL HTTPS pública gerada (ex.: `https://ysp-pwa-api.onrender.com`).
3. Salve essa URL na variável de repositório `YSP_API_BASE_URL` no GitHub (ou configure direto na aba **Ajustes** do PWA).

### Opção 2 — No seu PC Windows (R\$ 0 + IP residencial via Cloudflare Tunnel)
1. Execute `INICIAR-SERVIDOR-PC.bat` na pasta do projeto.
2. O script detecta automaticamente o `yt-dlp.exe` e `ffmpeg.exe` (inclusive da pasta do YSP Desktop) e sobe a API na porta `8787`.
3. Se tiver o `cloudflared` instalado, o script abre um túnel HTTPS público gratuito na hora e exibe a URL pronta para colar nos **Ajustes** do YSP no iPhone.
