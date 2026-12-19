import { t } from '../workspace/helpers';

export {
  Empty,
  ErrorNotice,
  Field,
  Toggle,
  panelClass,
  selectClass,
} from '../leave-workspace/common';
export { QueryBody, Summary } from '../roster/common';
export { Notice, Pager, Minutes } from '../scheduling-workspace/common';
export { Section } from '../work-limits/common';
export const pt = (key: string) => t('rosterPlanning.' + key);
export function Label({ group, value }: { group: string; value: string }) {
  const text = pt(group + '.' + value);
  return (
    <span>{text.startsWith('hr.rosterPlanning.') ? pt('unknown') : text}</span>
  );
}
export { validDate, rangeDays } from '../roster/validation';
