/** Employee numbers disambiguate same-named people without changing IDs. */
export function leavePersonLabel(person: {
  name: string;
  personnelCode?: string;
}) {
  const code = person.personnelCode?.trim();
  return code ? `${person.name} · ${code}` : person.name;
}

function distinguishLabels(base: Array<{ id: string; label: string }>) {
  const groups = new Map<string, string[]>();
  for (const item of base) {
    const ids = groups.get(item.label) ?? [];
    ids.push(item.id);
    groups.set(item.label, ids);
  }
  const result = new Map<string, string>();
  for (const [label, ids] of groups) {
    ids.sort();
    ids.forEach((id, index) => {
      if (ids.length === 1) {
        result.set(id, label);
        return;
      }
      const commonPrefix = (other?: string) => {
        let n = 0;
        while (other && n < id.length && n < other.length && id[n] === other[n])
          n++;
        return n;
      };
      const length = Math.max(
        8,
        commonPrefix(ids[index - 1]) + 1,
        commonPrefix(ids[index + 1]) + 1
      );
      result.set(id, `${label} · ${id.slice(0, length)}`);
    });
  }
  // A generated suffix may itself be part of somebody else's original name.
  // Reserve all currently unique labels first, then allocate distinct labels
  // for collisions in stable ID order without changing the selected IDs.
  const counts = new Map<string, number>();
  for (const label of result.values())
    counts.set(label, (counts.get(label) ?? 0) + 1);
  const used = new Set(
    [...result.values()].filter((label) => counts.get(label) === 1)
  );
  for (const [id, label] of [...result.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  )) {
    if (counts.get(label) === 1) continue;
    let candidate = `${label} · ${id}`;
    while (used.has(candidate)) candidate += ` · ${id}`;
    used.add(candidate);
    result.set(id, candidate);
  }
  return result;
}

/** Disambiguate identical employee labels using the shortest unique ID prefix. */
export function leavePersonLabels(
  people: Array<{ id: string; name: string; personnelCode?: string }>
) {
  return distinguishLabels(
    people.map((person) => ({ id: person.id, label: leavePersonLabel(person) }))
  );
}

/** If two visible labels still coincide, show their distinct account IDs. */
export function leaveApproverLabels(
  people: Array<{
    userId: string;
    name: string;
    role: string;
    personnelCode?: string | null;
  }>,
  roleName: (role: string) => string
) {
  return distinguishLabels(
    people.map((person) => ({
      id: person.userId,
      label: [person.name, roleName(person.role), person.personnelCode?.trim()]
        .filter(Boolean)
        .join(' · '),
    }))
  );
}
