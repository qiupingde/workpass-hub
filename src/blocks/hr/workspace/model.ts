import { createApplications } from './applications';
import { createDocuments } from './documents';
import { createFinance } from './finance';
import { createForms } from './forms';
import { createOverview } from './overview';
import { createPeople } from './people';
import { createPerson } from './person';
import { createRecords } from './records';
import { useWorkspaceState } from './state';
import { createTeam } from './team';
import { createTime } from './time';
import { createViewHelpers } from './view-helpers';

export function useWorkspaceModel() {
  const model0 = useWorkspaceState();
  const model1 = createForms({ ...model0 });
  const model2 = createViewHelpers({ ...model0, ...model1 });
  const model3 = createApplications({ ...model0, ...model1, ...model2 });
  const model4 = createTime({ ...model0, ...model1, ...model2, ...model3 });
  const model5 = createFinance({
    ...model0,
    ...model1,
    ...model2,
    ...model3,
    ...model4,
  });
  const model6 = createDocuments({
    ...model0,
    ...model1,
    ...model2,
    ...model3,
    ...model4,
    ...model5,
  });
  const model7 = createRecords({
    ...model0,
    ...model1,
    ...model2,
    ...model3,
    ...model4,
    ...model5,
    ...model6,
  });
  const model8 = createTeam({
    ...model0,
    ...model1,
    ...model2,
    ...model3,
    ...model4,
    ...model5,
    ...model6,
    ...model7,
  });
  const model9 = createPeople({
    ...model0,
    ...model1,
    ...model2,
    ...model3,
    ...model4,
    ...model5,
    ...model6,
    ...model7,
    ...model8,
  });
  const model10 = createPerson({
    ...model0,
    ...model1,
    ...model2,
    ...model3,
    ...model4,
    ...model5,
    ...model6,
    ...model7,
    ...model8,
    ...model9,
  });
  const model11 = createOverview({
    ...model0,
    ...model1,
    ...model2,
    ...model3,
    ...model4,
    ...model5,
    ...model6,
    ...model7,
    ...model8,
    ...model9,
    ...model10,
  });
  return {
    ...model0,
    ...model1,
    ...model2,
    ...model3,
    ...model4,
    ...model5,
    ...model6,
    ...model7,
    ...model8,
    ...model9,
    ...model10,
    ...model11,
  };
}
export type WorkspaceModel = ReturnType<typeof useWorkspaceModel>;
