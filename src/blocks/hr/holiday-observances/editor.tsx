import { useState } from 'react';

import type {
  HolidayObservanceDetail,
  HolidayOccurrenceReference,
} from '@/config/hr/holiday-observances';
import { Button } from '@/components/ui/button';

import { Entry, ErrorNotice, ht, Note, Notice, panelClass } from './common';
import { HolidayPersonPicker, OccurrencePicker } from './pickers';
import { useHolidayWrite, type HolidayContext } from './use-holidays';
import { validHolidayDate } from './validation';

export function ObservanceEditor({
  ctx,
  initial,
  replacing = false,
  onCancel,
}: {
  ctx: HolidayContext;
  initial?: HolidayObservanceDetail;
  replacing?: boolean;
  onCancel: () => void;
}) {
  const ops = useHolidayWrite();
  const [personId, setPerson] = useState(initial?.personId || ''),
    [personName, setName] = useState(initial?.personName || ''),
    [occurrence, setOccurrence] = useState<HolidayOccurrenceReference | null>(
      initial?.occurrence ?? null
    ),
    [observedOn, setDate] = useState(initial?.observedOn || ''),
    [basis, setBasis] = useState(initial?.applicabilityBasis || ''),
    [reason, setReason] = useState(initial?.managementReason || ''),
    [employeeNote, setNote] = useState(initial?.employeeNote || ''),
    [error, setError] = useState<unknown>(null);
  async function save() {
    setError(null);
    try {
      await ops.run('observance.save', {
        ...(initial && !replacing
          ? { id: initial.id, version: initial.version }
          : {}),
        personId,
        occurrenceId: occurrence!.id,
        observedOn,
        ...(replacing && initial
          ? { replacesId: initial.id, replacesVersion: initial.version }
          : {}),
        ...(initial?.replacesId && !replacing
          ? {
              replacesId: initial.replacesId,
              replacesVersion: initial.replacesVersion,
            }
          : {}),
        applicabilityBasis: basis.trim(),
        managementReason: reason.trim(),
        employeeNote: employeeNote.trim(),
      });
    } catch (e) {
      setError(e);
    }
  }
  return (
    <form
      className={panelClass}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="text-xl font-semibold">
        {ht(replacing ? 'replaceTitle' : initial ? 'editDraft' : 'newTitle')}
      </h2>
      <Notice>{ht(replacing ? 'replaceHelp' : 'draftHelp')}</Notice>
      <fieldset className="space-y-4" disabled={ops.busy || ops.unresolved}>
        {initial ? (
          <p>
            {personName} · {ht('originalOn')}: {occurrence?.originalOn}
          </p>
        ) : (
          <>
            <HolidayPersonPicker
              ctx={ctx}
              value={personId}
              name={personName}
              onChange={(id, name) => {
                setPerson(id);
                setName(name);
              }}
            />
            <OccurrencePicker
              ctx={ctx}
              value={occurrence}
              onChange={setOccurrence}
            />
          </>
        )}
        <Entry
          label="observedOn"
          value={observedOn}
          onChange={setDate}
          type="date"
          required
        />
        <Note label="applicabilityBasis" value={basis} onChange={setBasis} />
        <Note label="managementReason" value={reason} onChange={setReason} />
        <Note
          label="employeeNote"
          value={employeeNote}
          onChange={setNote}
          required={false}
        />
        <ErrorNotice error={error} />
        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            disabled={
              !personId ||
              !occurrence ||
              !validHolidayDate(observedOn) ||
              observedOn === occurrence.originalOn ||
              !basis.trim() ||
              !reason.trim()
            }
          >
            {ht('saveDraft')}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>
            {ht('backToList')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
