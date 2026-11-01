import React, { useState, useEffect } from 'react';
import { getRewardRules, DEFAULT_COIN_IMAGE_SRC } from './customerUserHelper';

export interface GBCoinProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  className?: string;
  size?: number | string;
  alt?: string;
  strokeWidth?: number | string;
  stroke?: string;
}

// In-memory warmed image cache for instant, zero-flicker rendering across views
let cachedActiveCoinSrc: string = DEFAULT_COIN_IMAGE_SRC;
if (typeof window !== 'undefined') {
  try {
    const rules = getRewardRules();
    if (rules?.coinImageUrl && typeof rules.coinImageUrl === 'string') {
      cachedActiveCoinSrc = rules.coinImageUrl.trim() || DEFAULT_COIN_IMAGE_SRC;
    }
    const preloader = new Image();
    preloader.src = cachedActiveCoinSrc;
    if (cachedActiveCoinSrc !== DEFAULT_COIN_IMAGE_SRC) {
      const defaultPreloader = new Image();
      defaultPreloader.src = DEFAULT_COIN_IMAGE_SRC;
    }
  } catch {}
}

/**
 * GBCoin Component:
 * Replaces generic coin emojis and SVG coin icons with the authentic
 * high-definition Gidhaur Bakery metallic red coin asset.
 * Includes instant in-memory decoding and zero-flicker screen transitions.
 */
export const GBCoin: React.FC<GBCoinProps> = ({
  className = 'w-[18px] h-[18px] inline-block align-middle object-contain',
  size,
  alt = 'Gidhaur Bakery Coin',
  src,
  style,
  strokeWidth: _strokeWidth,
  stroke: _stroke,
  ...rest
}) => {
  const [activeSrc, setActiveSrc] = useState<string>(() => src || cachedActiveCoinSrc);

  useEffect(() => {
    if (src) {
      setActiveSrc(src);
      return;
    }

    const handleRulesUpdated = (e: Event) => {
      try {
        const customEv = e as CustomEvent;
        const newSrc = customEv.detail?.coinImageUrl?.trim() || DEFAULT_COIN_IMAGE_SRC;
        cachedActiveCoinSrc = newSrc;
        setActiveSrc(newSrc);
        const p = new Image();
        p.src = newSrc;
      } catch {}
    };

    window.addEventListener('swadeep_reward_rules_updated', handleRulesUpdated);
    return () => {
      window.removeEventListener('swadeep_reward_rules_updated', handleRulesUpdated);
    };
  }, [src]);

  const dynamicStyle: React.CSSProperties = {
    ...style,
    ...(size ? { width: size, height: size, minWidth: size, minHeight: size } : {}),
  };

  return (
    <img
      src={src || activeSrc}
      alt={alt}
      className={`select-none pointer-events-none drop-shadow-xs shrink-0 ${className}`}
      style={dynamicStyle}
      draggable={false}
      loading="eager"
      decoding="sync"
      // @ts-ignore
      fetchPriority="high"
      {...rest}
    />
  );
};

export default GBCoin;
