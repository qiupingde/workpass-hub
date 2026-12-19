import { supportedLocales } from '../../config/locale';

const translatedLocales = supportedLocales.filter((locale) => locale !== 'en');
export const localeUrlPatterns = [
  {
    pattern: '/api/:path(.*)?',
    localized: supportedLocales.map((locale): [typeof locale, string] => [
      locale,
      '/api/:path(.*)?',
    ]),
  },
  {
    pattern: '/',
    localized: [
      ...translatedLocales.map((locale): [typeof locale, string] => [
        locale,
        `/${locale}`,
      ]),
      ['en', '/'] as ['en', string],
    ],
  },
  {
    pattern: '/:path(.*)?',
    localized: [
      ...translatedLocales.map((locale): [typeof locale, string] => [
        locale,
        `/${locale}/:path(.*)?`,
      ]),
      ['en', '/:path(.*)?'] as ['en', string],
    ],
  },
];
