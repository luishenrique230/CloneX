import { Zap } from 'lucide-react';

interface BrandLogoProps {
  size?: 'sm' | 'md';
  inverted?: boolean;
}

export function BrandLogo({ size = 'md', inverted = false }: BrandLogoProps) {
  const boxClass = size === 'sm' ? 'w-7 h-7 rounded-md' : 'w-8 h-8 rounded-lg';
  const iconClass = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const textClass = size === 'sm' ? 'text-base' : 'text-lg';

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <span
        className={`${boxClass} inline-flex items-center justify-center ${
          inverted ? 'bg-white text-[#0A0A0A]' : 'bg-[#0A0A0A] text-white'
        }`}
      >
        <Zap className={iconClass} strokeWidth={2.2} />
      </span>
      <span
        className={`${textClass} font-bold tracking-tight font-display ${
          inverted ? 'text-white' : 'text-[#0A0A0A]'
        }`}
      >
        Cloner<span className={inverted ? 'text-neutral-400' : 'text-[#525252]'}>X</span>
      </span>
    </span>
  );
}
