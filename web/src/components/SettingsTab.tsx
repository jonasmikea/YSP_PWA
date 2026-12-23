import React, { useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, Server, Share, Smartphone } from 'lucide-react';
import type { ServerHealth } from '../types';
import { APP_VERSION, isStandalonePwa } from '../api';

interface SettingsTabProps {
  apiBaseUrl: string;
  health: ServerHealth | null;
  checkingHealth: boolean;
  onSaveApiBaseUrl: (url: string) => void;
  onCheckHealth: () => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  apiBaseUrl,
  health,
  checkingHealth,
  onSaveApiBaseUrl,
  onCheckHealth
}) => {
  const [urlInput, setUrlInput] = useState(apiBaseUrl);
  const [copied, setCopied] = useState(false);
  const standalone = isStandalonePwa();

  const pwaPublicOrigin =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://jonasmikea.github.io/YSP_PWA/';
  const shortcutTemplate = `${pwaPublicOrigin}?url=`;

  const copyShortcutUrl = async () => {
    try {
      await navigator.clipboard.writeText(shortcutTemplate);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Server Connection Card */}
      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Server size={18} color="#FF3B5C" />
            <strong style={{ fontSize: '0.96rem' }}>Servidor de Extração (yt-dlp + FFmpeg)</strong>
          </div>
          <span className={`tag ${health?.ok ? 'tag-emerald' : 'tag-amber'}`}>
            {health?.ok ? 'Online' : 'Desconectado'}
          </span>
        </div>

        <p className="section-sub">
          Informe a URL HTTPS do seu servidor YSP rodando no <strong>Render / Railway / Fly.io</strong> ou no
          seu <strong>PC via Cloudflare Tunnel</strong> (<code>INICIAR-SERVIDOR-PC.bat</code>).
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveApiBaseUrl(urlInput);
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <input
            type="url"
            className="field-input"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://ysp-api.ccansti.dpdns.org"
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" className="btn btn-primary btn-sm" style={{ flex: 1 }}>
              Salvar servidor
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onCheckHealth}
              disabled={checkingHealth}
            >
              <RefreshCw size={14} className={checkingHealth ? 'spin' : ''} />
              Testar
            </button>
          </div>
        </form>

        {health?.ok && (
          <div className="code-block">
            yt-dlp: {health.ytDlpVersion} · FFmpeg: {health.ffmpegAvailable ? 'OK' : 'Ausente'} · Lote máx:{' '}
            {health.limits.maxPlaylistItems} faixas · Expiração: {health.limits.jobTtlMinutes} min
          </div>
        )}
      </section>

      {/* Install on iPhone Home Screen */}
      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Smartphone size={18} color="#FF3B5C" />
          <strong style={{ fontSize: '0.96rem' }}>Instalar no iPhone (Safari PWA)</strong>
        </div>
        {standalone ? (
          <p className="section-sub" style={{ color: '#6ee7a0' }}>
            Você já está usando o YSP instalado na Tela de Início do seu aparelho!
          </p>
        ) : (
          <ol className="step-list">
            <li>
              Abra esta página no navegador <strong>Safari</strong> do iPhone.
            </li>
            <li>
              Toque no botão <strong>Compartilhar</strong> (<Share size={13} style={{ verticalAlign: 'middle' }} />) na barra inferior.
            </li>
            <li>
              Role para baixo e toque em <strong>Adicionar à Tela de Início</strong> → <strong>Adicionar</strong>.
            </li>
          </ol>
        )}
      </section>

      {/* Apple Shortcuts Integration */}
      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <strong style={{ fontSize: '0.96rem' }}>Atalho do iOS (Menu Compartilhar)</strong>
        <p className="section-sub">
          Crie um atalho de 3 passos no app <strong>Atalhos</strong> da Apple para mandar links direto do
          YouTube, Spotify, TikTok ou Instagram para o YSP:
        </p>
        <ol className="step-list">
          <li>
            No app <strong>Atalhos</strong>, crie um novo atalho chamado <strong>Baixar no YSP</strong> e ative{' '}
            <em>Mostrar no Folheto Compartilhar</em> (aceitando URLs e Texto).
          </li>
          <li>
            Adicione a ação <strong>Codificar URL</strong> recebendo a <em>Entrada do Atalho</em>.
          </li>
          <li>
            Adicione a ação <strong>Abrir URLs</strong> juntando o prefixo abaixo com a URL codificada:
          </li>
        </ol>
        <div className="code-block">{shortcutTemplate}</div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyShortcutUrl()}>
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? 'Prefixo copiado!' : 'Copiar prefixo para o Atalho iOS'}
        </button>
      </section>

      {/* SAC & Version */}
      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: '0.96rem' }}>Sobre &amp; SAC</strong>
          <span className="tag tag-crimson">v{APP_VERSION}</span>
        </div>
        <p className="section-sub">
          YSP — You Save Play (iPhone / Web PWA). Parte do ecossistema Projetos DEV-JM.
        </p>
        <div style={{ display: 'flex', gap: 8 }}>
          <a
            href={`https://jonasmikea.github.io/Projetos_DEV_JM/sac.html?app=ysp-pwa&platform=iOS&v=${APP_VERSION}&kind=bug`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm"
            style={{ flex: 1 }}
          >
            <ExternalLink size={14} />
            Relatar Bug
          </a>
          <a
            href={`https://jonasmikea.github.io/Projetos_DEV_JM/sac.html?app=ysp-pwa&platform=iOS&v=${APP_VERSION}&kind=sugestao`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm"
            style={{ flex: 1 }}
          >
            <ExternalLink size={14} />
            Sugestão
          </a>
        </div>
      </section>
    </div>
  );
};
