import { isAppLocale } from '@/config/locale';

// There is no public sign-up: accounts are provisioned by administrators.
export type CentralAuthPath = '/forgot-password' | '/sign-in';

const authPaths: readonly string[] = ['/forgot-password', '/sign-in'];

/** Only operator configuration supplies the origin. Fixed paths deliberately
 * discard every query/hash, including email, token and callback parameters.
 */
export function centralAuthEntryUrl(
  operatorUrl: string,
  path: CentralAuthPath,
  locale: string = 'en'
): string | null {
  try {
    if (!authPaths.includes(path) || !isAppLocale(locale)) return null;
    const url = new URL(operatorUrl);
    const localHttp =
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      (url.protocol !== 'https:' && !localHttp) ||
      url.username ||
      url.password
    )
      return null;
    return new URL(locale === 'en' ? path : `/${locale}${path}`, url.origin)
      .href;
  } catch {
    return null;
  }
}
