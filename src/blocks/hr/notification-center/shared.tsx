import { useEffect, useRef } from 'react';

import { tDynamic } from '@/core/i18n/dynamic';
import {
  type NotificationChannel,
  type NotificationSource,
} from '@/config/hr/notification-types';
import { intlLocale } from '@/config/locale';
import { displayDateTimeFormat } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Checkbox } from '@/components/ui/checkbox';

export const t = (key: string) => tDynamic('hr.notifications.' + key);

export const date = (value: number) =>
  displayDateTimeFormat(intlLocale(getLocale()), {
    timeZone: 'Asia/Singapore',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));

export type Props = {
  initialTab?: string;
  initialChannel?: NotificationChannel;
  companyId: string;
  userId: string;
  sessionId: string;
  companyName: string;
  members: { userId: string; name?: string; email?: string; active: boolean }[];
  onSource: (source: NotificationSource) => void;
  verification?: { id: string; token: string };
  onVerified: () => void;
};

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <span>{label}</span>
    </label>
  );
}

export function NotificationQr({ value }: { value: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    void import('qrcode')
      .then((module) => {
        if (alive && ref.current)
          return module.toCanvas(ref.current, value, { width: 184, margin: 2 });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [value]);
  return (
    <canvas
      ref={ref}
      className="mx-auto max-w-full"
      role="img"
      aria-label={t('scanQr')}
    />
  );
}
