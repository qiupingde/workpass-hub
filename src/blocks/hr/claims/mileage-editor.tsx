import { claimToday } from '@/lib/hr-claim-date';
import { useState } from 'react';

import type { Draft } from '@/modules/hr/claims/types';
import { Button } from '@/components/ui/button';

import { ct } from './copy';
import { editText } from './edit-copy';
import { kmToMeters, mileageText as mt } from './mileage';

export function MileageEditor({
  draft,
  disabled,
  cancel,
  save,
}: {
  draft: Draft;
  disabled: boolean;
  cancel: () => void;
  save: (draft: Draft) => void;
}) {
  const m = draft.mileage!;
  const [distance, setDistance] = useState(String(m.meters / 1000)),
    [route, setRoute] = useState(m.route),
    [date, setDate] = useState(m.occurredOn),
    [purpose, setPurpose] = useState(draft.purpose),
    [invalid, setInvalid] = useState(false);
  return (
    <div className="grid gap-2">
      <label>
        {mt(4)}
        <input
          className="border-input bg-background w-full rounded-md border px-3 py-2"
          value={distance}
          disabled={disabled}
          onChange={(e) => setDistance(e.target.value)}
        />
      </label>
      <label>
        {mt(5)}
        <input
          className="border-input bg-background w-full rounded-md border px-3 py-2"
          value={route}
          disabled={disabled}
          onChange={(e) => setRoute(e.target.value)}
        />
      </label>
      <label>
        {ct(9)}
        <input
          className="border-input bg-background w-full rounded-md border px-3 py-2"
          type="date" max={claimToday()}
          value={date}
          disabled={disabled}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <label>
        {ct(13)}
        <input
          className="border-input bg-background w-full rounded-md border px-3 py-2"
          value={purpose}
          disabled={disabled}
          onChange={(e) => setPurpose(e.target.value)}
        />
      </label>
      {invalid && <p role="alert">{mt(6)}</p>}
      <div className="flex gap-2">
        <Button
          disabled={disabled}
          onClick={() => {
            const meters = kmToMeters(distance);
            if (!meters || !route.trim() || !date || !purpose.trim()) {
              setInvalid(true);
              return;
            }
            save({
              ...draft,
              purpose: purpose.trim(),
              mileage: { meters, route: route.trim(), occurredOn: date },
            });
          }}
        >
          {editText(1)}
        </Button>
        <Button variant="outline" disabled={disabled} onClick={cancel}>
          {ct(1)}
        </Button>
      </div>
    </div>
  );
}
