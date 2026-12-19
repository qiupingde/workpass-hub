export const validDate = (v: string) =>
  /^(20|21)\d{2}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
export const rangeDays = (a: string, b: string) =>
  validDate(a) && validDate(b)
    ? Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1
    : 0;
