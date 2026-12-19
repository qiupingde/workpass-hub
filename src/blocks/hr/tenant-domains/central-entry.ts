import { envConfigs } from '@/config';
import { isAppLocale } from '@/config/locale';

/** Operator configuration is the only source for the recovery origin. The
 * tenant domain row and public login API cannot supply redirect destinations.
 */
export function centralDomainSettingsUrl(
  companyId?: string,
  locale: unknown = 'en'
): string | null {
  try {
    const url = new URL(envConfigs.app_url);
    const localHttp =
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      (url.protocol !== 'https:' && !localHttp) ||
      url.username ||
      url.password
    )
      return null;
    // Language cookies are host-only; carry the current supported locale in
    // the central path when recovering from a company domain.
    url.pathname =
      isAppLocale(locale) && locale !== 'en'
        ? `/${locale}/hr/domains`
        : '/hr/domains';
    url.search = '';
    url.hash = '';
    if (companyId) url.searchParams.set('companyId', companyId);
    return url.toString();
  } catch {
    return null;
  }
}
