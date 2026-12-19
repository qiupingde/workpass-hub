import { createCommonForms } from './CommonForms';
import { createFinanceForms } from './FinanceForms';
import type { Context } from './form-context';
import { createPersonnelForms } from './PersonnelForms';
import { createTeamForms } from './TeamForms';
import { createTimeForms } from './TimeForms';

export function createForms(ctx: Context) {
  const m0 = createCommonForms({ ...ctx });
  const m1 = createPersonnelForms({ ...ctx, ...m0 });
  const m2 = createTeamForms({ ...ctx, ...m0, ...m1 });
  const m3 = createTimeForms({ ...ctx, ...m0, ...m1, ...m2 });
  const m4 = createFinanceForms({ ...ctx, ...m0, ...m1, ...m2, ...m3 });
  return { ...m0, ...m1, ...m2, ...m3, ...m4 };
}
export type FormsModel = ReturnType<typeof createForms>;
