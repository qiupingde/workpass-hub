import { isAppLocale, type AppLocale } from '@/config/locale';

/** Explicit overrides win. Unrecognized free-text nationality falls back to English. */
export function payslipLanguage(
  preference: string,
  nationality: string,
  homeRegion = ''
): AppLocale | null {
  if (preference !== 'auto') return isAppLocale(preference) ? preference : null;
  const key = nationality.normalize('NFKC').trim().toLowerCase();
  const regions: Record<string, AppLocale> = {
    bd: 'bn',
    bgd: 'bn',
    bangladesh: 'bn',
    bangladeshi: 'bn',
    বাংলাদেশ: 'bn',
    孟加拉国: 'bn',
    孟加拉: 'bn',
    my: 'ms',
    mys: 'ms',
    malaysia: 'ms',
    malaysian: 'ms',
    马来西亚: 'ms',
    th: 'th',
    tha: 'th',
    thailand: 'th',
    thai: 'th',
    ประเทศไทย: 'th',
    泰国: 'th',
    in: 'hi',
    ind: 'hi',
    india: 'hi',
    indian: 'hi',
    भारत: 'hi',
    இந்தியா: 'hi',
    印度: 'hi',
    mm: 'my',
    mmr: 'my',
    myanmar: 'my',
    burma: 'my',
    burmese: 'my',
    မြန်မာ: 'my',
    မြန်မာနိုင်ငံ: 'my',
    缅甸: 'my',
    cn: 'zh',
    chn: 'zh',
    china: 'zh',
    chinese: 'zh',
    中国: 'zh',
    sg: 'en',
    sgp: 'en',
    singapore: 'en',
    singaporean: 'en',
    新加坡: 'en',
  };
  // Nationality is free text: inherited object properties are not countries.
  const countryLanguage = Object.prototype.hasOwnProperty.call(regions, key)
    ? regions[key]
    : undefined;
  const region = homeRegion.normalize('NFKC').trim().toLowerCase();
  // Only use a regional rule in the matching country. The employee's explicit
  // choice always takes precedence; language cannot be inferred with certainty.
  if (
    countryLanguage === 'hi' &&
    ['tamil nadu', 'tamilnadu', 'in-tn', '泰米尔纳德邦', 'தமிழ்நாடு'].includes(
      region
    )
  )
    return 'ta';
  return countryLanguage ?? 'en';
}
