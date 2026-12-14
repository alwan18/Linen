import React, { useEffect, useState } from 'react';
import { PhIcon } from '../icons';

interface AssetImageProps {
  src: string;
  alt: string;
  filename?: string;
  compact?: boolean;
  loading?: 'eager' | 'lazy';
  className?: string;
  style?: React.CSSProperties;
}

export function AssetImage({
  src,
  alt,
  filename,
  compact = false,
  loading,
  className,
  style,
}: AssetImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed || !src) {
    return (
      <div className={`broken-media-fallback ${compact ? 'is-compact' : ''}`} role="img" aria-label={`Unavailable: ${alt}`}>
        <PhIcon name="image-broken" size={compact ? 14 : 22} />
        {!compact && (
          <>
            <span className="broken-media-title">{filename || alt}</span>
            <span className="broken-media-sub">File unavailable</span>
          </>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      className={className}
      style={style}
      onError={() => setFailed(true)}
    />
  );
}
