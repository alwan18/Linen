import { useEffect, useRef, useState } from 'react';

const COSMOS_HEART_PATH =
  'M12 7.392C18-.366 29 11.19 12 20.5-5 11.19 6-.366 12 7.392Z';

export function CosmosHeart({
  liked,
  size = 20,
}: {
  liked: boolean;
  size?: number;
}) {
  const [popping, setPopping] = useState(false);
  const prevLikedRef = useRef(liked);

  useEffect(() => {
    const wasLiked = prevLikedRef.current;
    prevLikedRef.current = liked;
    if (!wasLiked && liked) {
      setPopping(true);
      const t = window.setTimeout(() => setPopping(false), 360);
      return () => window.clearTimeout(t);
    }
    if (!liked) {
      setPopping(false);
    }
    return undefined;
  }, [liked]);

  return (
    <span
      className={`cosmos-heart-wrap ${liked ? 'is-liked' : ''} ${popping ? 'is-popping' : ''}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className="cosmos-heart-outline"
      >
        <path
          d={COSMOS_HEART_PATH}
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
      </svg>
      <span className="cosmos-heart-fill-layer">
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="currentColor"
        >
          <path
            d={COSMOS_HEART_PATH}
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    </span>
  );
}

export function CosmosChevron({
  open,
  size = 15,
}: {
  open: boolean;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`cosmos-chevron ${open ? 'is-open' : ''}`}
      aria-hidden="true"
    >
      <path
        className="cosmos-chevron-path"
        d={open ? 'M4.25 15.875 L12 8.125 L19.75 15.875' : 'M4.25 9.25 L12 17 L19.75 9.25'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
