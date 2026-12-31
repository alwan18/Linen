import { useEffect, useRef, useState } from 'react';
import { PhIcon } from '../icons';
import { prefersReducedMotion } from '../physics';
import { AssetImage } from './AssetImage';

export function isVideoType(assetType: string, src?: string): boolean {
  const t = assetType.toUpperCase();
  if (t === 'MP4' || t === 'MOV' || t === 'WEBM' || t === 'M4V') return true;
  if (src && /\.(mp4|mov|webm|m4v)(\?|$)/i.test(src)) return true;
  return false;
}

interface AssetMediaProps {
  src: string;
  poster?: string | null;
  alt: string;
  filename?: string;
  assetType: string;
  mode: 'card' | 'lightbox' | 'thumb';
  loading?: 'eager' | 'lazy';
  hovered?: boolean;
  onDimensionsDetected?: (width: number, height: number, durationSec?: number) => void;
}

export function AssetMedia({
  src,
  poster,
  alt,
  filename,
  assetType,
  mode,
  loading = 'eager',
  hovered = false,
  onDimensionsDetected,
}: AssetMediaProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    setPosterFailed(false);
  }, [poster]);

  const video = isVideoType(assetType, src);
  const cardPoster = mode === 'card' && !posterFailed ? poster : null;
  const preview = video && mode === 'card' && hovered && !prefersReducedMotion();

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !preview || failed || !v.closest('.asset-card')?.matches(':hover')) return;
    const reveal = () => v.classList.add('has-frame');
    let frame: number | undefined;
    if (cardPoster) {
      if (typeof v.requestVideoFrameCallback === 'function') {
        frame = v.requestVideoFrameCallback(reveal);
      } else {
        v.addEventListener('playing', reveal, { once: true });
      }
    }
    v.play().catch(() => {});
    return () => {
      if (frame !== undefined) v.cancelVideoFrameCallback(frame);
      v.removeEventListener('playing', reveal);
      v.classList.remove('has-frame');
      v.pause();
      if (!cardPoster && v.currentTime > 0) v.currentTime = 0;
    };
  }, [src, failed, cardPoster, preview]);

  if (!video) {
    return (
      <AssetImage
        src={src}
        alt={alt}
        filename={filename}
        compact={mode === 'thumb'}
        loading={loading}
      />
    );
  }

  if (poster && !posterFailed && mode === 'thumb') {
    return (
      <img
        src={poster}
        alt={alt}
        loading={loading}
        onError={() => setPosterFailed(true)}
      />
    );
  }

  if (mode === 'thumb') {
    if (failed || !src) {
      return (
        <div className="broken-media-fallback is-compact" role="img" aria-label={`Unavailable video: ${alt}`}>
          <PhIcon name="film-strip" size={14} />
        </div>
      );
    }
    const thumbSrc = src.includes('#') ? src : `${src}#t=0.001`;
    return (
      <video
        src={thumbSrc}
        muted
        playsInline
        preload="metadata"
        className="media-thumb-video"
        onError={() => setFailed(true)}
      />
    );
  }

  // Keep the same decoded poster mounted across hover, loading and playback.
  const posterImage = cardPoster && (
    <img src={cardPoster} alt={alt} loading={loading} onError={() => setPosterFailed(true)} />
  );
  if (posterImage && (!preview || failed || !src)) return <>{posterImage}</>;

  if (failed || !src) {
    return (
      <div className="broken-media-fallback" role="img" aria-label={`Unavailable video: ${alt}`}>
        <PhIcon name="film-strip" size={22} />
        <span className="broken-media-title">{filename || alt}</span>
        <span className="broken-media-sub">Video unavailable</span>
      </div>
    );
  }

  if (mode === 'lightbox') {
    return (
      <video
        ref={videoRef}
        src={src}
        poster={poster || undefined}
        className="lb-hero-video"
        controls
        autoPlay
        loop
        playsInline
        onError={() => setFailed(true)}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (v.videoWidth > 0 && v.videoHeight > 0) {
            onDimensionsDetected?.(v.videoWidth, v.videoHeight, Number.isFinite(v.duration) ? v.duration : undefined);
          }
        }}
      />
    );
  }

  const cardVideo = (
    <video
      ref={videoRef}
      src={src}
      className={cardPoster ? 'card-video-el card-video-preview' : 'card-video-el'}
      muted
      loop
      playsInline
      preload="metadata"
      onError={() => setFailed(true)}
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        if (v.videoWidth > 0 && v.videoHeight > 0) {
          onDimensionsDetected?.(v.videoWidth, v.videoHeight, Number.isFinite(v.duration) ? v.duration : undefined);
        }
      }}
    />
  );

  return <>{posterImage}{cardVideo}</>;
}
