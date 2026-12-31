import { useEffect, useRef, useState } from 'react';
import { Download, FileText, LoaderCircle, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { supabase } from './supabase';

export type ZenxMedia = {
  kind: 'image' | 'video' | 'file' | 'voice' | 'circle';
  path: string;
  name: string;
  mime: string;
  size: number;
  duration?: number;
  poster_path?: string;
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
    const validDuration = value?.duration === undefined || (Number.isFinite(value.duration) && value.duration >= 0 && value.duration <= 360000);
    const posterParts = typeof value?.poster_path === 'string' ? value.poster_path.split('/') : [];
    const validPoster = value?.poster_path === undefined || (posterParts.length === 3 && posterParts.every(part => part.length > 0 && part !== '.' && part !== '..') && posterParts[0] === parts[0] && posterParts[1] === parts[1]);
    return validPath && validSize && validName && validMime && validDuration && validPoster && ['image', 'video', 'file', 'voice', 'circle'].includes(value.kind) ? value : null;
  } catch { return null; }
}

const formatSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const formatTime = (seconds = 0) => {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
};
const WAVE = [7,12,18,10,23,15,8,19,26,13,9,22,16,28,12,18,8,23,14,19,10,25,15,8,20,13,24,11,17,7];
let activeCircleVideo: HTMLVideoElement | null = null;
let activeVoiceAudio: HTMLAudioElement | null = null;

function VideoCirclePlayer({ url, poster, durationMs = 0 }: { url: string; poster?: string; durationMs?: number }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const manuallyPausedRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationMs / 1000);
  const [playbackError, setPlaybackError] = useState(false);
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let observer: IntersectionObserver | null = null;
    video.muted = true;

    const pauseWhenHidden = () => {
      if (document.hidden) video.pause();
    };
    document.addEventListener('visibilitychange', pauseWhenHidden);

    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.35 && !manuallyPausedRef.current && !document.hidden) {
          void video.play().catch(() => setPlaying(false));
        } else {
          video.pause();
        }
      }, { threshold: [0, 0.35], rootMargin: '24px 0px' });
      observer.observe(containerRef.current ?? video);
    }

    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      if (activeCircleVideo === video) activeCircleVideo = null;
      video.pause();
    };
  }, [url]);

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      manuallyPausedRef.current = false;
      void video.play().catch(() => setPlaying(false));
    } else {
      manuallyPausedRef.current = true;
      video.pause();
    }
  };

  const toggleMuted = () => {
    const video = videoRef.current;
    const next = !muted;
    setMuted(next);
    if (video) {
      video.muted = next;
      if (!next && video.paused) {
        manuallyPausedRef.current = false;
        void video.play().catch(() => setPlaying(false));
      }
    }
  };

  if (playbackError) return <div className="video-circle-error"><span>Не удалось воспроизвести видео</span><a href={url} target="_blank" rel="noopener noreferrer">Открыть отдельно</a></div>;

  return <div ref={containerRef} className={`video-circle-player ${playing ? 'is-playing' : 'is-paused'}`} style={{ '--circle-progress': progress + '%' } as React.CSSProperties}>
    <video
      ref={videoRef}
      src={url}
      playsInline
      muted={muted}
      loop
      preload="none"
      poster={poster || undefined}
      disablePictureInPicture
      controlsList="nodownload noplaybackrate"
      onPlay={() => {
        const video = videoRef.current;
        if (activeCircleVideo && activeCircleVideo !== video) activeCircleVideo.pause();
        activeCircleVideo = video;
        setPlaying(true);
      }}
      onPause={() => {
        if (activeCircleVideo === videoRef.current) activeCircleVideo = null;
        setPlaying(false);
      }}
      onTimeUpdate={event => setCurrentTime(event.currentTarget.currentTime)}
      onError={() => setPlaybackError(true)}
      onLoadedMetadata={event => {
        const actual = event.currentTarget.duration;
        if (Number.isFinite(actual) && actual > 0) setDuration(actual);
      }}
      onClick={togglePlayback}
      aria-label="Видеокружок"
    />
    <button type="button" className="video-circle-play" onClick={togglePlayback} aria-label={playing ? 'Пауза' : 'Воспроизвести видеокружок'}>
      {playing ? <Pause size={17} fill="currentColor"/> : <Play size={19} fill="currentColor"/>}
    </button>
    <button type="button" className="video-circle-volume" onClick={toggleMuted} aria-label={muted ? 'Включить звук' : 'Выключить звук'}>
      {muted ? <VolumeX size={13}/> : <Volume2 size={13}/>}
    </button>
    <span className="video-circle-duration">{formatTime(currentTime)} / {formatTime(duration || durationMs / 1000)}</span>
  </div>;
}

function VoiceMessagePlayer({ url, durationMs = 0 }: { url: string; durationMs?: number }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationMs / 1000);
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  useEffect(() => () => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      if (activeVoiceAudio === audio) activeVoiceAudio = null;
    }
  }, [url]);

  const togglePlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setPlaying(false));
    else audio.pause();
  };

  return <div className="voice-message">
    <audio
      ref={audioRef}
      src={url}
      preload="none"
      onPlay={() => {
        const audio = audioRef.current;
        if (activeVoiceAudio && activeVoiceAudio !== audio) activeVoiceAudio.pause();
        if (audio) activeVoiceAudio = audio;
        setPlaying(true);
      }}
      onPause={() => {
        if (activeVoiceAudio === audioRef.current) activeVoiceAudio = null;
        setPlaying(false);
      }}
      onEnded={() => { setPlaying(false); setCurrentTime(0); }}
      onTimeUpdate={event => setCurrentTime(event.currentTarget.currentTime)}
      onLoadedMetadata={event => {
        const actual = event.currentTarget.duration;
        if (Number.isFinite(actual) && actual > 0) setDuration(actual);
      }}
    />
    <button type="button" className="voice-play" onClick={togglePlayback} aria-label={playing ? 'Пауза голосового сообщения' : 'Воспроизвести голосовое сообщение'}>
      {playing ? <Pause size={16} fill="currentColor"/> : <Play size={16} fill="currentColor"/>}
    </button>
    <div className="voice-content">
      <div className="voice-wave" aria-hidden="true">
        {WAVE.map((height, index) => <i key={index} className={index / WAVE.length * 100 <= progress ? 'played' : ''} style={{ height: height + 'px' }}/>)}
      </div>
      <input className="voice-seek" type="range" min={0} max={Math.max(duration, 0.1)} step={0.1} value={Math.min(currentTime, Math.max(duration, 0.1))} onChange={event => {
        const audio = audioRef.current;
        if (audio) { audio.currentTime = Number(event.target.value); setCurrentTime(audio.currentTime); }
      }} aria-label="Перемотка голосового сообщения"/>
      <div className="voice-time-row"><span>{formatTime(currentTime)}</span><span>{formatTime(duration || durationMs / 1000)}</span></div>
    </div>
  </div>;
}

export function MediaMessage({ body }: { body: string }) {
  const media = parseMediaBody(body);
  const [url, setUrl] = useState('');
  const [posterUrl, setPosterUrl] = useState('');
  const [failed, setFailed] = useState(false);

  const visibilityRef = useRef<HTMLDivElement | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    let started = false;
    let refreshTimer: number | null = null;
    let observer: IntersectionObserver | null = null;
    setUrl('');
    setPosterUrl('');
    setFailed(false);
    const client = supabase;
    if (!media || !client) return;

    const refreshSignedUrl = async () => {
      if (started) return;
      started = true;
      try {
        const { data, error } = await client.storage.from('chat-media').createSignedUrl(media.path, 3600);
        if (!alive) return;
        if (error || !data?.signedUrl) {
          setFailed(true);
          return;
        }
        setFailed(false);
        setUrl(data.signedUrl);
        if (media.poster_path) {
          const poster = await client.storage.from('chat-media').createSignedUrl(media.poster_path, 3600);
          if (!alive) return;
          if (!poster.error && poster.data?.signedUrl) setPosterUrl(poster.data.signedUrl);
        }
        refreshTimer = window.setTimeout(() => {
          started = false;
          void refreshSignedUrl();
        }, 50 * 60 * 1000);
      } catch {
        if (alive) setFailed(true);
      }
    };

    const target = visibilityRef.current;
    if (typeof IntersectionObserver === 'undefined' || !target) {
      void refreshSignedUrl();
    } else {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer?.disconnect();
          void refreshSignedUrl();
        }
      }, { rootMargin: '420px 0px', threshold: 0 });
      observer.observe(target);
    }

    return () => {
      alive = false;
      observer?.disconnect();
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
    };
  }, [media?.path, media?.poster_path, retry]);

  if (!media) return <span>{body}</span>;
  if (failed) return <div ref={visibilityRef} className="media-message">
    <span className="media-error">Не удалось загрузить вложение. Проверь соединение.</span>
    <button type="button" className="media-retry" onClick={() => setRetry(value => value + 1)}>Повторить</button>
  </div>;
  if (!url) return <div ref={visibilityRef} className="media-message"><span className="media-loading"><LoaderCircle size={14} className="spin"/> Загрузка вложения…</span></div>;

  if (media.kind === 'image') return <div ref={visibilityRef} className="media-message"><a className="media-image-link" href={url} target="_blank" rel="noopener noreferrer"><img className="media-image" src={url} alt={media.name} loading="lazy" decoding="async"/></a></div>;
  if (media.kind === 'circle') return <div ref={visibilityRef} className="media-message"><VideoCirclePlayer url={url} poster={posterUrl} durationMs={media.duration}/></div>;
  if (media.kind === 'video') return <div ref={visibilityRef} className="media-message"><video className="media-video" src={url} controls playsInline preload="none"/></div>;
  if (media.kind === 'voice') return <div ref={visibilityRef} className="media-message"><VoiceMessagePlayer url={url} durationMs={media.duration}/></div>;
  return <div ref={visibilityRef} className="media-message"><a className="media-file" href={url} target="_blank" rel="noreferrer" download={media.name}><span className="media-file-icon"><FileText size={19}/></span><span className="media-file-copy"><b>{media.name}</b><small>{formatSize(media.size)}</small></span><Download size={16}/></a></div>;
}
