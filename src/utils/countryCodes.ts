import type { Language } from '../types';

export interface CountryCallingOption {
  code: string;
  dial: string;
  en: string;
  ar: string;
  ru: string;
}

export const COUNTRY_CALLING_CODES: CountryCallingOption[] = [
  { code: 'SA', dial: '+966', en: 'Saudi Arabia', ar: 'السعودية', ru: 'Саудовская Аравия' },
  { code: 'AE', dial: '+971', en: 'UAE', ar: 'الإمارات', ru: 'ОАЭ' },
  { code: 'YE', dial: '+967', en: 'Yemen', ar: 'اليمن', ru: 'Йемен' },
  { code: 'EG', dial: '+20', en: 'Egypt', ar: 'مصر', ru: 'Египет' },
  { code: 'KW', dial: '+965', en: 'Kuwait', ar: 'الكويت', ru: 'Кувейт' },
  { code: 'QA', dial: '+974', en: 'Qatar', ar: 'قطر', ru: 'Катар' },
  { code: 'BH', dial: '+973', en: 'Bahrain', ar: 'البحرين', ru: 'Бахрейн' },
  { code: 'OM', dial: '+968', en: 'Oman', ar: 'عُمان', ru: 'Оман' },
  { code: 'JO', dial: '+962', en: 'Jordan', ar: 'الأردن', ru: 'Иордания' },
  { code: 'LB', dial: '+961', en: 'Lebanon', ar: 'لبنان', ru: 'Ливан' },
  { code: 'IQ', dial: '+964', en: 'Iraq', ar: 'العراق', ru: 'Ирак' },
  { code: 'SY', dial: '+963', en: 'Syria', ar: 'سوريا', ru: 'Сирия' },
  { code: 'PS', dial: '+970', en: 'Palestine', ar: 'فلسطين', ru: 'Палестина' },
  { code: 'MA', dial: '+212', en: 'Morocco', ar: 'المغرب', ru: 'Марокко' },
  { code: 'DZ', dial: '+213', en: 'Algeria', ar: 'الجزائر', ru: 'Алжир' },
  { code: 'TN', dial: '+216', en: 'Tunisia', ar: 'تونس', ru: 'Тунис' },
  { code: 'LY', dial: '+218', en: 'Libya', ar: 'ليبيا', ru: 'Ливия' },
  { code: 'SD', dial: '+249', en: 'Sudan', ar: 'السودان', ru: 'Судан' },
  { code: 'TR', dial: '+90', en: 'Turkey', ar: 'تركيا', ru: 'Турция' },
  { code: 'US', dial: '+1', en: 'USA / Canada', ar: 'أمريكا / كندا', ru: 'США / Канада' },
  { code: 'GB', dial: '+44', en: 'United Kingdom', ar: 'بريطانيا', ru: 'Великобритания' },
  { code: 'RU', dial: '+7', en: 'Russia / Kazakhstan', ar: 'روسيا / كازاخستان', ru: 'Россия / Казахстан' },
  { code: 'DE', dial: '+49', en: 'Germany', ar: 'ألمانيا', ru: 'Германия' },
  { code: 'FR', dial: '+33', en: 'France', ar: 'فرنسا', ru: 'Франция' },
  { code: 'IT', dial: '+39', en: 'Italy', ar: 'إيطاليا', ru: 'Италия' },
  { code: 'ES', dial: '+34', en: 'Spain', ar: 'إسبانيا', ru: 'Испания' },
  { code: 'NL', dial: '+31', en: 'Netherlands', ar: 'هولندا', ru: 'Нидерланды' },
  { code: 'SE', dial: '+46', en: 'Sweden', ar: 'السويد', ru: 'Швеция' },
  { code: 'CH', dial: '+41', en: 'Switzerland', ar: 'سويسرا', ru: 'Швейцария' },
  { code: 'UA', dial: '+380', en: 'Ukraine', ar: 'أوكرانيا', ru: 'Украина' },
  { code: 'BY', dial: '+375', en: 'Belarus', ar: 'بيلاروسيا', ru: 'Беларусь' },
  { code: 'UZ', dial: '+998', en: 'Uzbekistan', ar: 'أوزبكستان', ru: 'Узбекистан' },
  { code: 'AZ', dial: '+994', en: 'Azerbaijan', ar: 'أذربيجان', ru: 'Азербайджан' },
  { code: 'GE', dial: '+995', en: 'Georgia', ar: 'جورجيا', ru: 'Грузия' },
  { code: 'IN', dial: '+91', en: 'India', ar: 'الهند', ru: 'Индия' },
  { code: 'PK', dial: '+92', en: 'Pakistan', ar: 'باكستان', ru: 'Пакистан' },
  { code: 'BD', dial: '+880', en: 'Bangladesh', ar: 'بنغلاديش', ru: 'Бангладеш' },
  { code: 'MY', dial: '+60', en: 'Malaysia', ar: 'ماليزيا', ru: 'Малайзия' },
  { code: 'ID', dial: '+62', en: 'Indonesia', ar: 'إندونيسيا', ru: 'Индонезия' },
  { code: 'PH', dial: '+63', en: 'Philippines', ar: 'الفلبين', ru: 'Филиппины' },
  { code: 'CN', dial: '+86', en: 'China', ar: 'الصين', ru: 'Китай' },
  { code: 'JP', dial: '+81', en: 'Japan', ar: 'اليابان', ru: 'Япония' },
  { code: 'KR', dial: '+82', en: 'South Korea', ar: 'كوريا الجنوبية', ru: 'Южная Корея' },
  { code: 'BR', dial: '+55', en: 'Brazil', ar: 'البرازيل', ru: 'Бразилия' },
  { code: 'AU', dial: '+61', en: 'Australia', ar: 'أستراليا', ru: 'Австралия' },
];

export function formatCountryOption(opt: CountryCallingOption, lang: Language): string {
  const name = lang === 'ar' ? opt.ar : lang === 'ru' ? opt.ru : opt.en;
  return `${opt.dial} (${name})`;
}

export function combineWhatsappNumber(dialCode: string, localInput: string): string {
  const raw = (localInput || '').trim().replace(/[\s\-().]/g, '');
  if (!raw) return '';
  if (raw.startsWith('+')) {
    return raw;
  }
  if (raw.startsWith('00')) {
    return '+' + raw.slice(2);
  }
  const dialDigits = dialCode.replace(/^\+/, '');
  let localDigits = raw.replace(/\D/g, '');
  // Strip single leading zero if user typed national format (e.g. 0501234567 -> 501234567)
  if (localDigits.startsWith('0') && localDigits.length > 6) {
    localDigits = localDigits.replace(/^0+/, '');
  }
  if (!localDigits) return '';
  return `+${dialDigits}${localDigits}`;
}
