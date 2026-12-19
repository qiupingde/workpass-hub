import { localeNames, supportedLocales, type AppLocale } from '@/config/locale';
import { Input } from '@/components/ui/input';

import { Field, lt } from './common';

type Names = Partial<Record<AppLocale, string>>;
export function cleanNames(names: Names | undefined): Names | undefined {
  if (!names) return undefined;
  return Object.fromEntries(
    Object.entries(names)
      .map(([key, value]) => [key, value?.trim()])
      .filter(([, value]) => value)
  );
}

export function NameTranslations({
  title,
  value,
  onChange,
}: {
  title: string;
  value?: Names;
  onChange: (value: Names) => void;
}) {
  return (
    <details className="rounded-lg border p-4">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <p className="text-muted-foreground mt-2 text-sm">
        {lt('policyNameTranslationsHint')}
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {supportedLocales.map((locale) => (
          <Field key={locale} label={localeNames[locale]}>
            <Input
              maxLength={100}
              value={value?.[locale] || ''}
              onChange={(event) =>
                onChange({ ...value, [locale]: event.target.value })
              }
            />
          </Field>
        ))}
      </div>
    </details>
  );
}
