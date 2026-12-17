import type { Language } from '../types';

interface LanguageSwitcherProps {
  lang: Language;
  onChange: (lang: Language) => void;
}

const LANGS: { code: Language; label: string }[] = [
  { code: 'ar', label: 'العربية' },
  { code: 'en', label: 'EN' },
  { code: 'ru', label: 'RU' },
];

export function LanguageSwitcher({ lang, onChange }: LanguageSwitcherProps) {
  return (
    <div
      className="inline-flex items-center border border-[#E8DFC8] rounded-lg p-0.5 bg-white shrink-0"
      role="group"
      aria-label="Language selector"
    >
      {LANGS.map((item) => {
        const active = lang === item.code;
        return (
          <button
            key={item.code}
            type="button"
            onClick={() => onChange(item.code)}
            className={`px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#8C6D1F] hover:text-[#5F4509] hover:bg-[#FAF7F0]'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
