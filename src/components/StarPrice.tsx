interface StarPriceProps {
  price: string;
  size?: 'sm' | 'md';
  tone?: 'on-black' | 'on-white' | 'on-pink';
}

export function formatStarAmount(rawPrice: string): string {
  const cleaned = (rawPrice || '')
    .replace(/\$/g, '')
    .replace(/\bUSD\b/gi, '')
    .trim();
  return cleaned || '0';
}

export function StarPrice({
  price,
  size = 'md',
  tone = 'on-black',
}: StarPriceProps) {
  const amount = formatStarAmount(price);
  const iconClass = size === 'sm' ? 'w-4 h-4' : 'w-[18px] h-[18px]';
  const textClass =
    tone === 'on-black'
      ? size === 'sm'
        ? 'text-xs font-bold text-[#ECD06F]'
        : 'text-sm sm:text-base font-bold text-[#ECD06F]'
      : tone === 'on-pink'
      ? size === 'sm'
        ? 'text-xs font-bold text-[#6E4F0B]'
        : 'text-sm sm:text-base font-bold text-[#6E4F0B]'
      : 'text-xs font-bold text-[#7A5B11]';
  const starStroke = tone === 'on-pink' ? '#B8860B' : '#FFE680';

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-mono-tabular whitespace-nowrap shrink-0 ${textClass}`}
      aria-label={`${amount} Telegram Stars`}
    >
      <span>{amount}</span>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${iconClass} telegram-star-icon shrink-0`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="tgStarGoldGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFF2A8" />
            <stop offset="48%" stopColor="#F5C542" />
            <stop offset="100%" stopColor="#C98A12" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.25L14.88 8.08L21.32 9.02L16.66 13.56L17.76 19.98L12 16.95L6.24 19.98L7.34 13.56L2.68 9.02L9.12 8.08L12 2.25Z"
          fill="url(#tgStarGoldGrad)"
          stroke={starStroke}
          strokeWidth="0.9"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
