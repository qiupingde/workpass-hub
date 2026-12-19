import { tDynamic } from '@/core/i18n/dynamic';

/** An older server cannot prove that legacy clock-in is disabled. */
export function LegacyFaceCompatibilityNotice({
  allowed,
}: {
  allowed?: boolean;
}) {
  if (allowed === false) return null;
  return (
    <p role="alert" className="rounded-lg border border-amber-500 p-3 text-sm">
      {tDynamic(
        allowed === true
          ? 'hr.face.legacyClockInWarning'
          : 'hr.face.legacyClockInUnknown'
      )}
    </p>
  );
}
