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
  hovered,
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

  useEffect(() => {
    if (hovered === undefined || !video || mode !== 'card' || failed) return;
    const v = videoRef.current;
    if (!v) return;
    if (hovered && !prefersReducedMotion()) {
      v.play().catch(() => {});
    } else {
      v.pause();
      v.currentTime = 0;
    }
  }, [hovered, video, mode, src, failed]);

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

  // Thumbnail mode: show crisp poster image if available, else first video frame
  if (mode === 'thumb') {
    if (poster && !posterFailed) {
      return (
        <img
          src={poster}
          alt={alt}
          loading={loading}
          onError={() => setPosterFailed(true)}
        />
      );
    }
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

  // Gallery card mode: clean poster/first-frame at rest, smooth muted hover preview (Eagle / Savee / Designeer feel)
  return (
    <video
      ref={videoRef}
      src={src}
      poster={poster || undefined}
      className="card-video-el"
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
      onMouseEnter={
        hovered === undefined
          ? () => {
              const v = videoRef.current;
              if (v && !prefersReducedMotion()) v.play().catch(() => {});
            }
          : undefined
      }
      onMouseLeave={
        hovered === undefined
          ? () => {
              const v = videoRef.current;
              if (v) {
                v.pause();
                v.currentTime = 0;
              }
            }
          : undefined
      }
    />
  );
}
