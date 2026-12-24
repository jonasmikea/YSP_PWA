export type MediaType = 'VIDEO' | 'AUDIO';

export interface FormatOption {
  id: string;
  label: string;
  subLabel: string;
  container: string;
  mediaType: MediaType;
  formatSelector: string;
  audioFormat?: string;
  audioQuality?: string;
  height?: number;
  estimatedSizeBytes?: number;
}

export interface ExtractedMediaInfo {
  kind: 'single';
  sourceUrl: string;
  title: string;
  uploader: string;
  durationSec: number;
  thumbnailUrl?: string;
  extractor: string;
  directVideoStreamUrl?: string;
  directVideoHasAudio?: boolean;
  directAudioStreamUrl?: string;
  streamVideoToken?: string;
  streamAudioToken?: string;
  videoOptions: FormatOption[];
  audioOptions: FormatOption[];
}

export interface PlaylistEntryItem {
  id: string;
  index: number;
  title: string;
  uploader: string;
  durationSec: number;
  thumbnailUrl?: string;
  webpageUrl: string;
}

export interface ExtractedPlaylistInfo {
  kind: 'playlist';
  sourceUrl: string;
  title: string;
  uploader: string;
  thumbnailUrl?: string;
  entries: PlaylistEntryItem[];
}

export type InspectResponse = ExtractedMediaInfo | ExtractedPlaylistInfo;

export interface SearchResultItem {
  id: string;
  title: string;
  uploader: string;
  durationSec: number;
  thumbnailUrl?: string;
  webpageUrl: string;
  viewCount?: number;
}

export interface JobTrackStatus {
  index: number;
  title: string;
  artist: string;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  progress: number;
  statusLine: string;
  fileName?: string;
  fileSizeBytes?: number;
  errorMessage?: string;
}

export interface DownloadJobPublic {
  id: string;
  mode: 'single' | 'playlist';
  title: string;
  artist: string;
  thumbnailUrl?: string;
  formatLabel: string;
  mediaType: MediaType;
  status: 'QUEUED' | 'RUNNING' | 'PACKAGING' | 'READY' | 'FAILED';
  progress: number;
  statusLine: string;
  fileName?: string;
  fileSizeBytes?: number;
  downloadToken: string;
  errorMessage?: string;
  tracks: JobTrackStatus[];
  createdAt: number;
  expiresAt: number;
}

export interface ServerHealth {
  ok: boolean;
  version: string;
  ytDlpAvailable: boolean;
  ytDlpVersion: string;
  ffmpegAvailable: boolean;
  limits: {
    maxConcurrentJobs: number;
    maxPlaylistItems: number;
    jobTtlMinutes: number;
  };
  queue: {
    activeJobs: number;
    queuedJobs: number;
    storedJobs: number;
  };
}

export interface LibraryMediaItem {
  id: string;
  title: string;
  artist: string;
  mediaType: MediaType;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  durationSec: number;
  thumbnailUrl?: string;
  formatLabel: string;
  sourceJobId?: string;
  createdAt: number;
}

export interface LibraryPlaylist {
  id: string;
  name: string;
  itemIds: string[];
  thumbnailUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PlayableTrack {
  id: string;
  title: string;
  artist: string;
  mediaType: MediaType;
  thumbnailUrl?: string;
  durationSec?: number;
  source: 'offline' | 'stream';
  libraryId?: string;
  streamUrl?: string;
  fileName?: string;
  formatLabel?: string;
}

export type RepeatMode = 'off' | 'all' | 'one';
