import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FolderArchive,
  Loader2,
  Play,
  Trash2
} from 'lucide-react';
import type { DownloadJobPublic } from '../types';
import { formatBytes, yspApi } from '../api';

export interface JobAutoSaveState {
  status: 'saving' | 'saved' | 'error';
  libraryId?: string;
  savedTrackIds?: Record<number, string>;
  error?: string;
}

interface DownloadsTabProps {
  apiBaseUrl: string;
  jobs: DownloadJobPublic[];
  autoSaveByJob: Record<string, JobAutoSaveState>;
  onRemoveJob: (jobId: string) => void;
  onPlayLibraryId: (libraryId: string) => void;
  onExportLibraryId: (libraryId: string) => void;
}

export const DownloadsTab: React.FC<DownloadsTabProps> = ({
  apiBaseUrl,
  jobs,
  autoSaveByJob,
  onRemoveJob,
  onPlayLibraryId,
  onExportLibraryId
}) => {
  const separateServersNotice = (
    <div className="alert-banner is-info" role="note">
      <Clock size={17} color="#FFB020" style={{ flexShrink: 0, marginTop: 2 }} />
      <span>
        <strong>Servidores separados + Salvamento duplo:</strong> o download pode demorar alguns
        segundos para começar. Ao terminar, o arquivo é salvo automaticamente na{' '}
        <strong>Biblioteca Offline do YSP</strong> e enviado para o seu aparelho (no iPhone, use{' '}
        <strong>Salvar no celular</strong> para gravar no app Arquivos).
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
            Cole um link do YouTube, Spotify, TikTok ou Instagram na aba Início. O arquivo será
            salvo automaticamente na sua <strong>Biblioteca Offline</strong> e disponibilizado para
            salvar no smartphone.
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
        const autoSave = autoSaveByJob[job.id];
        const mainDownloadUrl =
          job.status === 'READY'
            ? yspApi.buildJobFileUrl(apiBaseUrl, job.id, job.downloadToken)
            : undefined;
        const isZip = Boolean(job.fileName?.endsWith('.zip'));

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
                  {autoSave?.status === 'saving' ? (
                    <>
                      <Loader2 size={15} className="spin" color="#FFB020" />
                      <span style={{ color: '#fde68a' }}>
                        Salvando automaticamente na Biblioteca Offline...
                      </span>
                    </>
                  ) : autoSave?.status === 'saved' ? (
                    <>
                      <CheckCircle2 size={15} />
                      <span>Salvo na Biblioteca Offline · Pronto no celular</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={15} />
                      <span>{job.statusLine}</span>
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  {autoSave?.libraryId && !isZip && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ flex: 1 }}
                      onClick={() => onPlayLibraryId(autoSave.libraryId!)}
                    >
                      <Play size={16} />
                      Tocar agora
                    </button>
                  )}

                  {autoSave?.libraryId && !isZip ? (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ flex: 1 }}
                      onClick={() => onExportLibraryId(autoSave.libraryId!)}
                    >
                      <Download size={16} />
                      Salvar no celular
                    </button>
                  ) : (
                    <a
                      href={mainDownloadUrl}
                      download={job.fileName || undefined}
                      className="btn btn-primary btn-block"
                    >
                      {isZip ? <FolderArchive size={18} /> : <Download size={18} />}
                      {isZip ? 'Salvar ZIP da Playlist no celular' : 'Salvar no celular (Arquivos)'}
                    </a>
                  )}
                </div>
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
                  const savedTrackLibId = autoSave?.savedTrackIds?.[tr.index];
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
                          {savedTrackLibId
                            ? 'Salvo na Biblioteca Offline ✓'
                            : tr.errorMessage || tr.statusLine}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        {savedTrackLibId && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => onPlayLibraryId(savedTrackLibId)}
                            title="Tocar esta faixa"
                          >
                            <Play size={13} />
                          </button>
                        )}
                        {savedTrackLibId ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onExportLibraryId(savedTrackLibId)}
                            title="Salvar no celular"
                          >
                            <Download size={13} />
                          </button>
                        ) : (
                          trackUrl && (
                            <a
                              href={trackUrl}
                              download={tr.fileName || undefined}
                              className="btn btn-secondary btn-sm"
                            >
                              <Download size={13} />
                            </a>
                          )
                        )}
                      </div>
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
