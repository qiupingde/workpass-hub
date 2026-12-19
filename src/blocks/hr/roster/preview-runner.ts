import type { RosterMutationResult, RosterPlan } from '@/config/hr/roster';

/** Every portion requires a POST with a fresh key; GET only reads its new version. */
export async function advanceRosterPreview(options: {
  initial: RosterPlan;
  restart: boolean;
  stopped: () => boolean;
  post: (plan: RosterPlan, restart: boolean) => Promise<RosterMutationResult>;
  read: () => Promise<RosterPlan>;
  onProgress: (plan: RosterPlan) => void;
}) {
  let plan = options.initial;
  for (let count = 0; count < 100 && !options.stopped(); count += 1) {
    const restart = count === 0 && options.restart;
    if (plan.previewComplete && !restart) return plan;
    if (!plan.canPreview) throw new Error('preview_not_available');
    const result = await options.post(plan, restart);
    if (options.stopped()) return null;
    const next = await options.read();
    if (options.stopped()) return null;
    if (
      next.id !== plan.id ||
      next.version !== result.version ||
      next.selectionHash !== options.initial.selectionHash ||
      next.counts.personDays !== options.initial.counts.personDays ||
      (!restart &&
        !next.previewComplete &&
        next.previewProcessed <= plan.previewProcessed)
    )
      throw new Error('preview_changed');
    options.onProgress(next);
    plan = next;
    if (plan.previewComplete) return plan;
  }
  if (!options.stopped()) throw new Error('preview_changed');
  return null;
}
