/** Fixed HTTPS resolver. Never fetch a user-controlled host, URL, or redirect.
 * Protocol reference: https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/
 */
export async function resolveDomainTxt(recordName: string): Promise<string[]> {
  if (
    !/^_workpass-challenge\.[a-z0-9.-]+$/.test(recordName) ||
    recordName.length > 253
  )
    throw new Error('Invalid DNS verification record.');
  const url = new URL('https://cloudflare-dns.com/dns-query');
  url.searchParams.set('name', recordName);
  url.searchParams.set('type', 'TXT');
  url.searchParams.set('cd', 'false');
  const response = await fetch(url, {
    headers: { accept: 'application/dns-json' },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  });
  if (!response.ok || !response.body)
    throw new Error('DNS verification is temporarily unavailable.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 65536) {
        await reader.cancel();
        throw new Error('DNS verification response is too large.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const body = JSON.parse(new TextDecoder().decode(bytes));
  if (body.TC || ![0, 3].includes(body.Status) || body.CD === true)
    throw new Error('DNS verification is temporarily unavailable.');
  if (
    !Array.isArray(body.Question) ||
    body.Question.length !== 1 ||
    body.Question[0].type !== 16 ||
    canonicalName(body.Question[0].name) !== recordName
  )
    throw new Error('Unexpected DNS verification response.');
  if (body.Status === 3) return [];
  return (Array.isArray(body.Answer) ? body.Answer : [])
    .filter(
      (answer: any) =>
        answer.type === 16 && canonicalName(answer.name) === recordName
    )
    .map((answer: any) => parseTxt(answer.data))
    .filter((value: string | null): value is string => value !== null);
}

function canonicalName(value: unknown) {
  return typeof value === 'string'
    ? value.toLowerCase().replace(/\.$/, '')
    : '';
}

/** Challenge values are ASCII; DNS character-string segments can be split by a provider. */
export function parseTxt(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  const matches = [...value.matchAll(/"(?:[^"\\]|\\(?:[0-9]{3}|.))*"/g)];
  if (!matches.length) return null;
  let position = 0;
  for (const match of matches) {
    if (value.slice(position, match.index).trim()) return null;
    position = match.index! + match[0].length;
  }
  if (value.slice(position).trim()) return null;
  try {
    return matches
      .map(([part]) =>
        part
          .slice(1, -1)
          .replace(/\\([0-9]{3}|.)/g, (_, escape: string) =>
            /^\d{3}$/.test(escape)
              ? String.fromCharCode(Number(escape))
              : escape
          )
      )
      .join('');
  } catch {
    return null;
  }
}
