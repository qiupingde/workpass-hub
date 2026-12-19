/**
 * Minimal browser loader for the Google Maps JavaScript API.
 *
 * The key is a public, HTTP-referrer-restricted browser key read from
 * VITE_GOOGLE_MAPS_API_KEY. Without a key, or when the script, the key or the
 * network fails, callers fall back to manual address and coordinate entry.
 */
import { envConfigs } from '@/config';

export const googleMapsApiKey = (): string =>
  (envConfigs.google_maps_api_key ?? '').trim();

let loading: Promise<any> | null = null;
let failed = false;

/** Resolves to `google.maps`; rejects (once, then fast) when unavailable. */
export function loadGoogleMaps(key = googleMapsApiKey()): Promise<any> {
  if (typeof window === 'undefined')
    return Promise.reject(new Error('Google Maps needs a browser'));
  if (!key) return Promise.reject(new Error('Google Maps key not configured'));
  const w = window as any;
  if (w.google?.maps?.Map) return Promise.resolve(w.google.maps);
  if (failed) return Promise.reject(new Error('Google Maps failed to load'));
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const fail = (message: string) => {
      failed = true;
      loading = null;
      reject(new Error(message));
    };
    const timer = window.setTimeout(() => fail('Google Maps timed out'), 15000);
    // Called by the API for an invalid, unauthorised or referrer-blocked key.
    w.gm_authFailure = () => {
      window.clearTimeout(timer);
      failed = true;
      window.dispatchEvent(new Event('workpass:maps-auth-failure'));
    };
    w.__workpassMapsReady = () => {
      window.clearTimeout(timer);
      if (w.google?.maps?.Map) resolve(w.google.maps);
      else fail('Google Maps did not initialise');
    };
    const script = document.createElement('script');
    const params = new URLSearchParams({
      key,
      v: 'weekly',
      loading: 'async',
      libraries: 'geocoding',
      region: 'SG',
      callback: '__workpassMapsReady',
    });
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      fail('Google Maps script failed to load');
    };
    document.head.appendChild(script);
  });
  return loading;
}

export const googleMapsFailed = () => failed;
