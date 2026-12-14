import React, { useEffect, useRef, useState } from 'react';
import { PhIcon } from '../icons';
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
  onDimensionsDetected,
}: AssetMediaProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const video = isVideoType(assetType, src);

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
    if (poster) {
      return <AssetImage src={poster} alt={alt} filename={filename} compact loading={loading} />;
    }
    return (
      <video
        src={src}
        muted
        playsInline
        preload="metadata"
        className="media-thumb-video"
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
      onMouseEnter={() => {
        const v = videoRef.current;
        if (v) v.play().catch(() => {});
      }}
      onMouseLeave={() => {
        const v = videoRef.current;
        if (v) {
          v.pause();
          v.currentTime = 0;
        }
      }}
    />
  );
}
