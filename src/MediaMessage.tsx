import { useEffect, useState } from 'react';
import { Download, FileText, LoaderCircle, Play } from 'lucide-react';
import { supabase } from './supabase';

export type ZenxMedia = {
  kind: 'image' | 'video' | 'file' | 'voice' | 'circle';
  path: string;
  name: string;
  mime: string;
  size: number;
  duration?: number;
};

export const MEDIA_PREFIX = 'ZENX_MEDIA:';

export function parseMediaBody(body: string): ZenxMedia | null {
  if (!body.startsWith(MEDIA_PREFIX)) return null;
  try {
    const value = JSON.parse(body.slice(MEDIA_PREFIX.length)) as ZenxMedia;
    const parts = typeof value?.path === 'string' ? value.path.split('/') : [];
    const validPath = parts.length === 3 && parts.every(part => part.length > 0 && part !== '.' && part !== '..');
    const validSize = Number.isSafeInteger(value?.size) && value.size >= 1 && value.size <= 50 * 1024 * 1024;
    const validName = typeof value?.name === 'string' && value.name.length > 0 && value.name.length <= 120;
    const validMime = typeof value?.mime === 'string' && value.mime.length > 0 && value.mime.length <= 120;
    return validPath && validSize && validName && validMime && ['image', 'video', 'file', 'voice', 'circle'].includes(value.kind) ? value : null;
  } catch { return null; }
}

const formatSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const formatDuration = (ms = 0) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

export function MediaMessage({ body }: { body: string }) {
  const media = parseMediaBody(body);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!media || !supabase) return;
    supabase.storage.from('chat-media').createSignedUrl(media.path, 600)
      .then(({ data, error }) => {
        if (!alive) return;
        if (error || !data?.signedUrl) setFailed(true);
        else setUrl(data.signedUrl);
      });
    return () => { alive = false; };
  }, [media?.path]);

  if (!media) return <span>{body}</span>;
  if (failed) return <span className="media-error">Файл недоступний або видалений</span>;
  if (!url) return <span className="media-loading"><LoaderCircle size={15} className="spin"/> Завантаження вкладення…</span>;

  if (media.kind === 'image') return <a className="media-image-link" href={url} target="_blank" rel="noopener noreferrer"><img className="media-image" src={url} alt={media.name}/></a>;
  if (media.kind === 'video' || media.kind === 'circle') return <video className={media.kind === 'circle' ? 'media-circle' : 'media-video'} src={url} controls playsInline preload="metadata"/>;
  if (media.kind === 'voice') return <div className="voice-message"><div className="voice-icon"><Play size={15} fill="currentColor"/></div><div className="voice-content"><audio src={url} controls preload="metadata"/><span>{formatDuration(media.duration)} · Голосове повідомлення</span></div></div>;
  return <a className="media-file" href={url} target="_blank" rel="noreferrer" download={media.name}><span className="media-file-icon"><FileText size={20}/></span><span className="media-file-copy"><b>{media.name}</b><small>{formatSize(media.size)}</small></span><Download size={17}/></a>;
}
