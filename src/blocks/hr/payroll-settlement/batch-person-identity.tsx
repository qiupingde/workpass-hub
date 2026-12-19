import { pt } from './common';

export type BatchPerson = {
  personId: string;
  name: string;
  personCode?: string;
};

/** The stable ID distinguishes missing or duplicated employee numbers across pages. */
export function batchPersonAccessibleLabel(person: BatchPerson) {
  return [person.name, person.personCode?.trim(), person.personId]
    .filter(Boolean)
    .join(' · ');
}

export function BatchPersonIdentity({ person }: { person: BatchPerson }) {
  return (
    <div>
      <p className="font-semibold">{person.name}</p>
      {person.personCode?.trim() && (
        <p>
          {pt('personCode')}: {person.personCode}
        </p>
      )}
      <p className="text-sm break-all">
        {pt('batchPersonId')}: {person.personId}
      </p>
    </div>
  );
}
