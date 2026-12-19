import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';

import {
  insideSingapore,
  roundCoordinate,
  SINGAPORE_BOUNDS,
  SINGAPORE_CENTER,
} from '@/config/hr/geo';
import { googleMapsApiKey, loadGoogleMaps } from '@/lib/google-maps';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

export type LocationValue = {
  address: string;
  latitude: string;
  longitude: string;
};

export type LocationPickerLabels = {
  address: string;
  latitude: string;
  longitude: string;
  search: string;
  searchButton: string;
  searchEmpty: string;
  help: string;
  unavailable: string;
  loading: string;
  outside: string;
  incomplete: string;
  clear: string;
  region: string;
};

/** Parses a typed coordinate; plain decimals only (the server is stricter). */
const coordinate = (value: string) =>
  /^\s*-?\d{1,3}(\.\d+)?\s*$/.test(value) ? Number(value) : null;

/** Client-side hint only; the server validates the same Singapore bounds. */
export function locationIssue(
  value: LocationValue
): 'incomplete' | 'outside' | null {
  const hasLat = value.latitude.trim() !== '',
    hasLng = value.longitude.trim() !== '';
  if (!hasLat && !hasLng) return null;
  if (hasLat !== hasLng) return 'incomplete';
  return insideSingapore(
    coordinate(value.latitude),
    coordinate(value.longitude)
  )
    ? null
    : 'outside';
}

const fixed = (n: number) => String(roundCoordinate(n));

/**
 * Address + point picker. With a browser Maps key the point can be searched,
 * clicked or dragged; without one (or on any load failure) the same address
 * and latitude/longitude inputs remain the manual fallback.
 */
export function LocationPicker({
  value,
  onChange,
  labels,
  disabled,
  radiusMeters,
  showAddress = true,
  apiKey = googleMapsApiKey(),
}: {
  value: LocationValue;
  onChange: (value: LocationValue) => void;
  labels: LocationPickerLabels;
  disabled?: boolean;
  /** Draws the attendance geofence circle around the point. */
  radiusMeters?: number;
  showAddress?: boolean;
  apiKey?: string;
}) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const maps = useRef<{
    api: any;
    map: any;
    marker: any;
    circle: any;
    geocoder: any;
  } | null>(null);
  const latest = useRef(value);
  latest.current = value;
  const change = useRef(onChange);
  change.current = onChange;
  const [status, setStatus] = useState<'off' | 'loading' | 'ready' | 'failed'>(
    apiKey ? 'loading' : 'off'
  );
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const issue = locationIssue(value);

  // Load once and build the map; every failure falls back to manual entry.
  useEffect(() => {
    if (!apiKey || !container.current) return;
    let cancelled = false;
    const onAuthFailure = () => setStatus('failed');
    window.addEventListener('workpass:maps-auth-failure', onAuthFailure);
    loadGoogleMaps(apiKey)
      .then((api) => {
        if (cancelled || !container.current) return;
        const lat = coordinate(latest.current.latitude),
          lng = coordinate(latest.current.longitude);
        const point = insideSingapore(lat, lng)
          ? { lat: lat!, lng: lng! }
          : {
              lat: SINGAPORE_CENTER.latitude,
              lng: SINGAPORE_CENTER.longitude,
            };
        const map = new api.Map(container.current, {
          center: point,
          zoom: insideSingapore(lat, lng) ? 17 : 11,
          minZoom: 10,
          restriction: {
            latLngBounds: SINGAPORE_BOUNDS,
            strictBounds: false,
          },
          streetViewControl: false,
          mapTypeControl: false,
          fullscreenControl: false,
          clickableIcons: false,
        });
        const marker = new api.Marker({
          map,
          position: point,
          draggable: !disabled,
          visible: insideSingapore(lat, lng),
        });
        const circle = new api.Circle({
          map,
          center: point,
          radius: radiusMeters ?? 0,
          visible: Boolean(radiusMeters) && insideSingapore(lat, lng),
          strokeOpacity: 0.7,
          strokeWeight: 1,
          fillOpacity: 0.12,
          clickable: false,
        });
        const pick = (latLng: any) => {
          change.current({
            ...latest.current,
            latitude: fixed(latLng.lat()),
            longitude: fixed(latLng.lng()),
          });
        };
        if (!disabled) {
          map.addListener('click', (e: any) => e.latLng && pick(e.latLng));
          marker.addListener('dragend', (e: any) => e.latLng && pick(e.latLng));
        }
        maps.current = {
          api,
          map,
          marker,
          circle,
          geocoder: new api.Geocoder(),
        };
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('failed');
      });
    return () => {
      cancelled = true;
      window.removeEventListener('workpass:maps-auth-failure', onAuthFailure);
      maps.current = null;
    };
    // The map is built once; later value changes are synced below.
  }, [apiKey]);

  // Keep marker and circle in sync with typed or picked coordinates.
  useEffect(() => {
    const m = maps.current;
    if (!m) return;
    const lat = coordinate(value.latitude),
      lng = coordinate(value.longitude);
    const valid = insideSingapore(lat, lng);
    m.marker.setVisible(valid);
    m.circle.setVisible(valid && Boolean(radiusMeters));
    if (radiusMeters) m.circle.setRadius(radiusMeters);
    if (!valid) return;
    const point = { lat: lat!, lng: lng! };
    m.marker.setPosition(point);
    m.circle.setCenter(point);
    if (!m.map.getBounds()?.contains(point)) m.map.panTo(point);
  }, [value.latitude, value.longitude, radiusMeters, status]);

  const search = async () => {
    const m = maps.current;
    const text = query.trim() || value.address.trim();
    if (!m || !text) return;
    setSearching(true);
    setNotFound(false);
    try {
      const { results } = await m.geocoder.geocode({
        address: text,
        componentRestrictions: { country: 'SG' },
        bounds: SINGAPORE_BOUNDS,
      });
      const hit = (results ?? []).find((r: any) =>
        insideSingapore(
          r.geometry?.location?.lat(),
          r.geometry?.location?.lng()
        )
      );
      if (!hit) {
        setNotFound(true);
        return;
      }
      const location = hit.geometry.location;
      onChange({
        address: showAddress
          ? String(hit.formatted_address ?? text).slice(0, 500)
          : value.address,
        latitude: fixed(location.lat()),
        longitude: fixed(location.lng()),
      });
      m.map.setCenter(location);
      m.map.setZoom(17);
    } catch {
      setNotFound(true);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-3">
      {showAddress && (
        <Field>
          <FieldLabel htmlFor={id + '-address'}>{labels.address}</FieldLabel>
          <Input
            id={id + '-address'}
            className="h-11 text-base sm:h-10 sm:text-sm"
            maxLength={500}
            value={value.address}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, address: e.target.value })}
          />
        </Field>
      )}
      {status !== 'off' && status !== 'failed' && (
        <div className="flex gap-2">
          <Input
            aria-label={labels.search}
            placeholder={labels.search}
            className="h-11 min-w-0 flex-1 text-base sm:h-10 sm:text-sm"
            value={query}
            disabled={disabled || status !== 'ready'}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter searches instead of submitting the surrounding form.
              if (e.key === 'Enter') {
                e.preventDefault();
                void search();
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:h-10"
            disabled={disabled || status !== 'ready' || searching}
            onClick={() => void search()}
          >
            {searching ? <Loader2 className="animate-spin" /> : <Search />}
            {labels.searchButton}
          </Button>
        </div>
      )}
      {apiKey && status !== 'failed' && (
        <div className="relative">
          <div
            ref={container}
            role="region"
            aria-label={labels.region}
            className="bg-muted h-64 w-full overflow-hidden rounded-md border sm:h-72"
          />
          {status === 'loading' && (
            <p className="text-muted-foreground absolute inset-0 flex items-center justify-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" />
              {labels.loading}
            </p>
          )}
        </div>
      )}
      {(status === 'off' || status === 'failed') && (
        <p
          role="status"
          className="text-muted-foreground flex items-start gap-2 rounded-md border border-dashed p-3 text-sm"
        >
          <MapPin className="mt-0.5 size-4 shrink-0" />
          {labels.unavailable}
        </p>
      )}
      {notFound && (
        <p role="status" className="text-destructive text-sm">
          {labels.searchEmpty}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        {(['latitude', 'longitude'] as const).map((key) => (
          <Field key={key}>
            <FieldLabel htmlFor={id + '-' + key}>{labels[key]}</FieldLabel>
            <Input
              id={id + '-' + key}
              className="h-11 min-w-0 text-base sm:h-10 sm:text-sm"
              inputMode="decimal"
              autoComplete="off"
              value={value[key]}
              disabled={disabled}
              aria-invalid={issue !== null || undefined}
              onChange={(e) => onChange({ ...value, [key]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <FieldDescription>{labels.help}</FieldDescription>
      {issue && (
        <p role="alert" className="text-destructive text-sm">
          {labels[issue]}
        </p>
      )}
      {(value.latitude || value.longitude) && !disabled && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onChange({ ...value, latitude: '', longitude: '' })}
        >
          {labels.clear}
        </Button>
      )}
    </div>
  );
}
