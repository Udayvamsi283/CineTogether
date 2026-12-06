import React from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  showWordmark = true,
}) => {
  const iconDim = size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-11 w-11' : 'h-8 w-8';
  const textSize = size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <svg
        className={iconDim}
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="16" fill="#13131E" />
        <rect
          x="1.5"
          y="1.5"
          width="61"
          height="61"
          rx="14.5"
          stroke="#8B5CF6"
          strokeOpacity="0.45"
          strokeWidth="2"
        />
        <circle
          cx="24"
          cy="32"
          r="13"
          fill="#7C3AED"
          fillOpacity="0.28"
          stroke="#A78BFA"
          strokeWidth="2.5"
        />
        <circle
          cx="40"
          cy="32"
          r="13"
          fill="#4F46E5"
          fillOpacity="0.28"
          stroke="#818CF8"
          strokeWidth="2.5"
        />
        <path d="M29 25.5L39 32L29 38.5V25.5Z" fill="#FAFAFA" />
      </svg>
      {showWordmark && (
        <span className={`font-semibold tracking-tight text-zinc-100 ${textSize}`}>
          Cine<span className="text-violet-400">Together</span>
        </span>
      )}
    </div>
  );
};
