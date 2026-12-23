import React from 'react';
import { AlertCircle, CheckCircle2, Clock, Download, FolderArchive, Loader2, Trash2 } from 'lucide-react';
import type { DownloadJobPublic } from '../types';
import { formatBytes, yspApi } from '../api';

interface DownloadsTabProps {
  apiBaseUrl: string;
  jobs: DownloadJobPublic[];
  onRemoveJob: (jobId: string) => void;
}

export const DownloadsTab: React.FC<DownloadsTabProps> = ({ apiBaseUrl, jobs, onRemoveJob }) => {
  const separateServersNotice = (
    <div className="alert-banner is-info" role="note">
      <Clock size={17} color="#FFB020" style={{ flexShrink: 0, marginTop: 2 }} />
      <span>
        <strong>Servidores separados:</strong> o download pode demorar alguns segundos para começar
        enquanto o servidor prepara o arquivo. Assim que concluir, toque em{' '}
        <strong>Salvar no iPhone</strong>.
      </span>
    </div>
  );

  if (jobs.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {separateServersNotice}
        <div className="card" style={{ textAlign: 'center', padding: '36px 20px' }}>
          <Download size={36} color="#9898A6" style={{ marginBottom: 8 }} />
          <h2 className="section-title" style={{ fontSize: '1.1rem' }}>
            Nenhum download ainda
          </h2>
          <p className="section-sub">
            Cole um link do YouTube, Spotify, TikTok ou Instagram na aba Início. O servidor processa o
            arquivo mesmo se você bloquear o iPhone, depois é só tocar em <strong>Salvar no iPhone</strong>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {separateServersNotice}
      {jobs.map((job) => {
        const pct = Math.round((job.progress || 0) * 100);
        const mainDownloadUrl =
          job.status === 'READY'
            ? yspApi.buildJobFileUrl(apiBaseUrl, job.id, job.downloadToken)
            : undefined;

        return (
          <article key={job.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
              <div className="meta-col">
                <p className="meta-title" style={{ fontSize: '0.94rem' }}>
                  {job.title}
                </p>
                <p className="meta-sub">
                  {job.formatLabel}
                  {job.fileSizeBytes ? ` · ${formatBytes(job.fileSizeBytes)}` : ''}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => onRemoveJob(job.id)}
                aria-label="Remover da lista"
              >
                <Trash2 size={16} />
              </button>
            </div>

            {(job.status === 'QUEUED' || job.status === 'RUNNING' || job.status === 'PACKAGING') && (
              <>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${Math.max(6, pct)}%` }} />
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: '0.8rem',
                    color: 'var(--ink-2)'
                  }}
                >
                  <Loader2 size={15} className="spin" color="#FF3B5C" />
                  <span>{job.statusLine}</span>
                </div>
              </>
            )}

            {job.status === 'READY' && mainDownloadUrl && (
              <>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.8rem',
                    color: '#6ee7a0'
                  }}
                >
                  <CheckCircle2 size={15} />
                  <span>{job.statusLine}</span>
                </div>

                <a
                  href={mainDownloadUrl}
                  download={job.fileName || undefined}
                  className="btn btn-primary btn-block"
                >
                  {job.fileName?.endsWith('.zip') ? <FolderArchive size={18} /> : <Download size={18} />}
                  {job.fileName?.endsWith('.zip')
                    ? 'Salvar ZIP da Playlist no iPhone'
                    : 'Salvar no iPhone (Arquivos)'}
                </a>
              </>
            )}

            {job.status === 'FAILED' && (
              <div className="alert-banner is-error">
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{job.errorMessage || job.statusLine}</span>
              </div>
            )}

            {/* Playlist per-track breakdown */}
            {job.mode === 'playlist' && job.tracks.length > 0 && (
              <div
                style={{
                  borderTop: '1px solid var(--border)',
                  paddingTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6
                }}
              >
                {job.tracks.map((tr) => {
                  const trackUrl =
                    tr.status === 'COMPLETED'
                      ? yspApi.buildJobFileUrl(apiBaseUrl, job.id, job.downloadToken, tr.index)
                      : undefined;
                  return (
                    <div
                      key={tr.index}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        fontSize: '0.78rem'
                      }}
                    >
                      <div className="meta-col">
                        <div style={{ color: 'var(--ink)', fontWeight: 500 }}>
                          {tr.index}. {tr.title}
                        </div>
                        <div
                          style={{
                            color: tr.status === 'FAILED' ? '#ff8fa3' : 'var(--ink-muted)',
                            fontSize: '0.74rem'
                          }}
                        >
                          {tr.errorMessage || tr.statusLine}
                        </div>
                      </div>
                      {trackUrl && (
                        <a
                          href={trackUrl}
                          download={tr.fileName || undefined}
                          className="btn btn-secondary btn-sm"
                          style={{ flexShrink: 0 }}
                        >
                          <Download size={14} />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
};
