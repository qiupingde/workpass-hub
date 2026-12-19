/** Compact a SELECT's scalar bind parameters into one JSON parameter for D1.
 * Only SQL placeholders are replaced; SQL literals and identifiers stay intact.
 * Values remain bound, never interpolated into SQL. */
export function packSelect(sqlText: string, params: unknown[]) {
  if (!/^\s*select\b/i.test(sqlText))
    throw new Error('Only SELECT can use packed bindings');
  if (
    params.some(
      (x) =>
        x !== null &&
        (typeof x === 'number'
          ? !Number.isFinite(x)
          : typeof x !== 'string' && typeof x !== 'boolean')
    )
  )
    throw new Error('Unsupported packed parameter');
  let out = '',
    index = 0,
    quote = '',
    line = false,
    block = false;
  for (let i = 0; i < sqlText.length; i++) {
    const c = sqlText[i],
      n = sqlText[i + 1];
    if (line) {
      out += c;
      if (c === '\n') line = false;
      continue;
    }
    if (block) {
      out += c;
      if (c === '*' && n === '/') {
        out += n;
        i++;
        block = false;
      }
      continue;
    }
    if (quote) {
      out += c;
      if (c === quote) {
        if (n === quote) {
          out += n;
          i++;
        } else quote = '';
      }
      continue;
    }
    if (c === '-' && n === '-') {
      out += c + n;
      i++;
      line = true;
      continue;
    }
    if (c === '/' && n === '*') {
      out += c + n;
      i++;
      block = true;
      continue;
    }
    if (c === '[') throw new Error('Bracket-quoted SQL is unsupported');
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      out += c;
      continue;
    }
    if (c === '?') {
      if (/[0-9]/.test(n ?? ''))
        throw new Error('Unexpected numbered placeholder');
      out += `json_extract(?1,'$[${index++}]')`;
      continue;
    }
    out += c;
  }
  if (quote || block || index !== params.length)
    throw new Error('Invalid packed SQL');
  return { sql: out, args: [JSON.stringify(params)] };
}
export async function executePackedSelect(
  client: any,
  query: { sql: string; params: unknown[] }
) {
  const packed = packSelect(query.sql, query.params);
  if (typeof client.prepare === 'function')
    return (
      await client
        .prepare(packed.sql)
        .bind(...packed.args)
        .all()
    ).results;
  return (await client.execute({ sql: packed.sql, args: packed.args })).rows;
}
