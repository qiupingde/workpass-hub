import { configuredText } from '@/lib/hr-config-text';

type Snapshot = {
  code: string;
  name: string;
  nameTranslations: Record<string, string>;
};

/** Preserve every saved label rather than implying the first is the only name. */
export function ProjectSnapshotLabels({
  labels,
  locale,
}: {
  labels: Snapshot[];
  locale: string;
}) {
  return labels.map((label, index) => (
    <span className={index ? 'block' : undefined} key={index}>
      {configuredText(label.name, label.nameTranslations, locale)} ·{' '}
      {label.code}
    </span>
  ));
}
