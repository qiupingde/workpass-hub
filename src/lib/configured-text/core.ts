import { z } from 'zod';

export const LOCALES = [
  'en',
  'zh',
  'bn',
  'ms',
  'th',
  'hi',
  'my',
  'ta',
] as const;
export type Locale = (typeof LOCALES)[number];
export type ErrorCode =
  | 'INVALID_INPUT'
  | 'SCOPE_MISMATCH'
  | 'POLICY_MISMATCH'
  | 'VERSION_CONFLICT'
  | 'PRIMARY_TRANSLATION_REQUIRED'
  | 'TRANSLATIONS_REQUIRED'
  | 'REVIEW_REQUIRED';
export class ConfigTextError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly locales: readonly Locale[] = []
  ) {
    super(code);
    this.name = 'ConfigTextError';
  }
}
function fail(code: ErrorCode, locales: Locale[] = []): never {
  throw new ConfigTextError(code, locales);
}
const locale = z.enum(LOCALES);
const id = z.string().regex(/^[A-Za-z0-9_.:\-]{1,100}$/);
const version = z.number().int().safe().positive();
const scopeSchema = z
  .object({
    companyId: id,
    entityType: id,
    entityId: id,
    entityRevision: version,
    field: id,
  })
  .strict();
export type TextScope = z.infer<typeof scopeSchema>;
const policySchema = z
  .object({
    companyId: id,
    version,
    defaultLocale: locale,
    enabledClientLocales: z.array(locale).min(1).max(8),
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.enabledClientLocales).size === v.enabledClientLocales.length &&
      v.enabledClientLocales.includes(v.defaultLocale)
  );
export type LanguagePolicy = z.infer<typeof policySchema>;
/** Server-owned registry definition, never let a client downgrade a required label to proper_name. */
export interface FieldSpec {
  mode: 'localized' | 'proper_name';
  kind: 'label' | 'description';
}
const stringMap = z.partialRecord(locale, z.string());
const draftSchema = z
  .object({
    schemaVersion: z.literal(1),
    scope: scopeSchema,
    version,
    languagePolicyVersion: version,
    mode: z.enum(['localized', 'proper_name']),
    kind: z.enum(['label', 'description']),
    translations: stringMap,
    canonicalText: z.string().nullable(),
  })
  .strict();
export type DraftText = z.infer<typeof draftSchema>;
export interface ReviewEvidence {
  scope: TextScope;
  draftVersion: number;
  languagePolicyVersion: number;
  reviewedTranslations: Partial<Record<Locale, string>>;
  reviewedCanonicalText: string | null;
}
export interface PublishedText {
  schemaVersion: 1;
  status: 'published';
  scope: TextScope;
  version: number;
  sourceDraftVersion: number;
  mode: FieldSpec['mode'];
  kind: FieldSpec['kind'];
  languagePolicy: LanguagePolicy;
  translations: Partial<Record<Locale, string>>;
  canonicalText: string | null;
}
export interface LegacyText {
  schemaVersion: 0;
  status: 'legacy';
  scope: TextScope;
  version: number;
  text: string;
  originLocale: null;
}
export type ClientText = PublishedText | LegacyText;
export interface ResolvedText {
  text: string;
  requestedLocale: string;
  resolvedLocale: Locale | null;
  fallback: boolean;
  reason:
    | 'exact'
    | 'default_locale'
    | 'unsupported_locale'
    | 'canonical_name'
    | 'legacy_unknown';
  sourceVersion: number;
}

/** Reject non-JSON objects, accessors, dangerous keys and cycles before a schema touches values. */
function jsonData(value: unknown, depth = 0, seen = new Set<object>()): void {
  if (depth > 16) fail('INVALID_INPUT');
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('INVALID_INPUT');
    return;
  }
  if (typeof value !== 'object' || seen.has(value)) fail('INVALID_INPUT');
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value) && proto !== Array.prototype) fail('INVALID_INPUT');
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null)
    fail('INVALID_INPUT');
  if (Object.getOwnPropertySymbols(value).length) fail('INVALID_INPUT');
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(descriptors).length > 64) fail('INVALID_INPUT');
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype' ||
      !('value' in descriptor)
    )
      fail('INVALID_INPUT');
    if (Array.isArray(value) && key === 'length') continue;
    jsonData(descriptor.value, depth + 1, seen);
  }
  seen.delete(value);
}
function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  jsonData(raw);
  const result = schema.safeParse(raw);
  if (!result.success) fail('INVALID_INPUT');
  return result.data;
}
/** Presence test only: preserve combining marks/joiners inside actual text verbatim. */
export function hasVisibleText(value: unknown): boolean {
  return typeof value === 'string' && /[\p{L}\p{N}\p{P}\p{S}]/u.test(value);
}
function cleanText(value: string, kind: FieldSpec['kind']): string {
  const result = value.trim();
  const forbidden =
    kind === 'label'
      ? /[\u0000-\u001f\u007f]/u
      : /[\u0000-\u0008\u000b-\u001f\u007f]/u;
  if (
    !hasVisibleText(result) ||
    result.length > (kind === 'label' ? 180 : 2000) ||
    forbidden.test(result) ||
    /[\u202a-\u202e\u2066-\u2069]/u.test(result)
  )
    fail('INVALID_INPUT');
  return result;
}
function cleanMap(
  raw: Partial<Record<Locale, string>>,
  kind: FieldSpec['kind']
) {
  const out: Partial<Record<Locale, string>> = {};
  for (const key of LOCALES)
    if (raw[key] !== undefined) out[key] = cleanText(raw[key], kind);
  return out;
}
function assertScope(actual: TextScope, expected: TextScope) {
  const a = parse(scopeSchema, actual),
    b = parse(scopeSchema, expected);
  if (
    Object.keys(a).some(
      (key) => a[key as keyof TextScope] !== b[key as keyof TextScope]
    )
  )
    fail('SCOPE_MISMATCH');
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}
export function parseLanguagePolicy(raw: unknown): LanguagePolicy {
  const p = parse(policySchema, raw);
  p.enabledClientLocales = LOCALES.filter((l) =>
    p.enabledClientLocales.includes(l)
  );
  return p;
}
/** Supported app language normalization, deliberately excludes Traditional Chinese. */
export function normalizeLocale(raw: unknown): Locale | null {
  if (
    typeof raw !== 'string' ||
    raw.length > 64 ||
    !/^[a-z]{2}(?:[-_][a-z]{4})?(?:[-_](?:[a-z]{2}|\d{3}))?$/i.test(raw)
  )
    return null;
  let canonical: string;
  try {
    canonical = Intl.getCanonicalLocales(raw.replaceAll('_', '-'))[0];
  } catch {
    return null;
  }
  const [base, ...parts] = canonical.split('-');
  if (!(LOCALES as readonly string[]).includes(base)) return null;
  if (
    base === 'zh' &&
    (parts.includes('Hant') ||
      (parts.some((p) => ['TW', 'HK', 'MO'].includes(p)) &&
        !parts.includes('Hans')))
  )
    return null;
  const script = parts.find((p) => p.length === 4);
  const scripts: Record<Locale, string> = {
    en: 'Latn',
    zh: 'Hans',
    bn: 'Beng',
    ms: 'Latn',
    th: 'Thai',
    hi: 'Deva',
    my: 'Mymr',
    ta: 'Taml',
  };
  if (script && script !== scripts[base as Locale]) return null;
  return base as Locale;
}
function requestTag(raw: unknown): string {
  if (
    typeof raw !== 'string' ||
    raw.length > 64 ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(raw)
  )
    fail('INVALID_INPUT');
  try {
    return Intl.getCanonicalLocales(raw.replaceAll('_', '-'))[0];
  } catch {
    return raw;
  }
}
export function parseDraft(
  raw: unknown,
  expectedScope: TextScope,
  rawPolicy: LanguagePolicy,
  spec: FieldSpec
): DraftText {
  const d = parse(draftSchema, raw),
    p = parseLanguagePolicy(rawPolicy);
  assertScope(d.scope, expectedScope);
  if (
    d.scope.companyId !== p.companyId ||
    d.languagePolicyVersion !== p.version
  )
    fail('POLICY_MISMATCH');
  if (d.mode !== spec.mode || d.kind !== spec.kind) fail('INVALID_INPUT');
  d.translations = cleanMap(d.translations, d.kind);
  if (d.mode === 'localized') {
    if (d.canonicalText !== null) fail('INVALID_INPUT');
    if (!d.translations[p.defaultLocale])
      fail('PRIMARY_TRANSLATION_REQUIRED', [p.defaultLocale]);
  } else {
    if (d.canonicalText === null) fail('INVALID_INPUT');
    d.canonicalText = cleanText(d.canonicalText, d.kind);
  }
  return d;
}
export function coverage(
  draft: DraftText,
  policy: LanguagePolicy,
  spec: FieldSpec
) {
  const d = parseDraft(draft, draft.scope, policy, spec),
    p = parseLanguagePolicy(policy);
  const missing =
    d.mode === 'localized'
      ? p.enabledClientLocales.filter((l) => !d.translations[l])
      : [];
  return {
    missing,
    complete: missing.length === 0,
    enabledLocales: [...p.enabledClientLocales],
    defaultLocale: p.defaultLocale,
  };
}
/** All context/review values must come from current authorized persisted server state. */
export function publishText(
  raw: unknown,
  context: {
    scope: TextScope;
    policy: LanguagePolicy;
    spec: FieldSpec;
    expectedDraftVersion: number;
    publicationVersion: number;
    review: ReviewEvidence;
  }
): PublishedText {
  const d = parseDraft(raw, context.scope, context.policy, context.spec),
    p = parseLanguagePolicy(context.policy);
  const review = parse(
    z
      .object({
        scope: scopeSchema,
        draftVersion: version,
        languagePolicyVersion: version,
        reviewedTranslations: stringMap,
        reviewedCanonicalText: z.string().nullable(),
      })
      .strict(),
    context.review
  );
  assertScope(review.scope, d.scope);
  if (
    d.version !== context.expectedDraftVersion ||
    review.draftVersion !== d.version ||
    !Number.isSafeInteger(context.publicationVersion) ||
    context.publicationVersion < 1
  )
    fail('VERSION_CONFLICT');
  if (review.languagePolicyVersion !== p.version) fail('POLICY_MISMATCH');
  const missing = coverage(d, p, context.spec).missing;
  if (missing.length) fail('TRANSLATIONS_REQUIRED', missing);
  const reviewed: Partial<Record<Locale, string>> = {};
  for (const l of LOCALES)
    if (
      d.translations[l] !== undefined &&
      review.reviewedTranslations[l] === d.translations[l]
    )
      reviewed[l] = d.translations[l];
  if (d.mode === 'localized') {
    const unreviewed = p.enabledClientLocales.filter((l) => !reviewed[l]);
    if (unreviewed.length) fail('REVIEW_REQUIRED', unreviewed);
  } else if (review.reviewedCanonicalText !== d.canonicalText)
    fail('REVIEW_REQUIRED');
  return deepFreeze({
    schemaVersion: 1,
    status: 'published',
    scope: structuredClone(d.scope),
    version: context.publicationVersion,
    sourceDraftVersion: d.version,
    mode: d.mode,
    kind: d.kind,
    languagePolicy: structuredClone(p),
    translations: reviewed,
    canonicalText: d.canonicalText,
  });
}
export function parsePublished(
  raw: unknown,
  expectedScope: TextScope
): PublishedText {
  const p = parse(
    z
      .object({
        schemaVersion: z.literal(1),
        status: z.literal('published'),
        scope: scopeSchema,
        version,
        sourceDraftVersion: version,
        mode: z.enum(['localized', 'proper_name']),
        kind: z.enum(['label', 'description']),
        languagePolicy: policySchema,
        translations: stringMap,
        canonicalText: z.string().nullable(),
      })
      .strict(),
    raw
  );
  assertScope(p.scope, expectedScope);
  parseDraft(
    {
      schemaVersion: 1,
      scope: p.scope,
      version: p.sourceDraftVersion,
      languagePolicyVersion: p.languagePolicy.version,
      mode: p.mode,
      kind: p.kind,
      translations: p.translations,
      canonicalText: p.canonicalText,
    },
    expectedScope,
    p.languagePolicy,
    { mode: p.mode, kind: p.kind }
  );
  if (
    p.mode === 'localized' &&
    p.languagePolicy.enabledClientLocales.some((l) => !p.translations[l])
  )
    fail('TRANSLATIONS_REQUIRED');
  // Persisted/transported snapshots must already be canonical; do not silently rewrite history.
  if (
    Object.entries(p.translations).some(
      ([, value]) => cleanText(value, p.kind) !== value
    ) ||
    (p.canonicalText !== null &&
      cleanText(p.canonicalText, p.kind) !== p.canonicalText)
  )
    fail('INVALID_INPUT');
  return deepFreeze(p);
}
export function legacyText(
  scope: TextScope,
  text: string,
  sourceVersion: number
): LegacyText {
  const parsedScope = parse(scopeSchema, scope);
  if (
    !Number.isSafeInteger(sourceVersion) ||
    sourceVersion < 1 ||
    typeof text !== 'string' ||
    text.length > 10000 ||
    /[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)
  )
    fail('INVALID_INPUT');
  return deepFreeze({
    schemaVersion: 0,
    status: 'legacy',
    scope: parsedScope,
    version: sourceVersion,
    text,
    originLocale: null,
  });
}
function parseClientText(raw: unknown, expectedScope: TextScope): ClientText {
  jsonData(raw);
  if (!raw || typeof raw !== 'object') fail('INVALID_INPUT');
  if ((raw as { schemaVersion?: unknown }).schemaVersion === 1)
    return parsePublished(raw, expectedScope);
  const l = parse(
    z
      .object({
        schemaVersion: z.literal(0),
        status: z.literal('legacy'),
        scope: scopeSchema,
        version,
        text: z.string(),
        originLocale: z.null(),
      })
      .strict(),
    raw
  );
  assertScope(l.scope, expectedScope);
  return legacyText(l.scope, l.text, l.version);
}
export function resolveText(
  raw: ClientText,
  expectedScope: TextScope,
  requestedLocale: string
): ResolvedText {
  const text = parseClientText(raw, expectedScope),
    tag = requestTag(requestedLocale),
    requested = normalizeLocale(tag);
  if (text.schemaVersion === 0)
    return {
      text: text.text,
      requestedLocale: tag,
      resolvedLocale: null,
      fallback: true,
      reason: 'legacy_unknown',
      sourceVersion: text.version,
    };
  if (requested && text.translations[requested])
    return {
      text: text.translations[requested]!,
      requestedLocale: tag,
      resolvedLocale: requested,
      fallback: false,
      reason: 'exact',
      sourceVersion: text.version,
    };
  if (text.mode === 'proper_name')
    return {
      text: text.canonicalText!,
      requestedLocale: tag,
      resolvedLocale: null,
      fallback: false,
      reason: 'canonical_name',
      sourceVersion: text.version,
    };
  return {
    text: text.translations[text.languagePolicy.defaultLocale]!,
    requestedLocale: tag,
    resolvedLocale: text.languagePolicy.defaultLocale,
    fallback: true,
    reason: requested ? 'default_locale' : 'unsupported_locale',
    sourceVersion: text.version,
  };
}
/** viewerEpoch is an opaque non-secret identity/auth generation, never a token or password. */
export function localizedCacheKey(
  text: ClientText,
  scope: TextScope,
  requestedLocale: string,
  viewerEpoch: string
) {
  const p = parseClientText(text, scope);
  if (!id.safeParse(viewerEpoch).success) fail('INVALID_INPUT');
  return [
    'tenant-config-text',
    1,
    scope.companyId,
    viewerEpoch,
    scope.entityType,
    scope.entityId,
    scope.entityRevision,
    scope.field,
    p.version,
    p.schemaVersion === 1 ? p.languagePolicy.version : 0,
    requestTag(requestedLocale),
  ] as const;
}
/** React text children / Compose Text are the normal sinks. Never use innerHTML. */
export function escapeHtmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
