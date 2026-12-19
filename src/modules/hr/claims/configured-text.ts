import { z } from 'zod';

import type { AtomicStep } from '@/core/db/atomic';
import {
  legacyText,
  localizedCacheKey,
  parseDraft,
  parseLanguagePolicy,
  parsePublished,
  publishText,
  resolveText,
  type ClientText,
  type DraftText,
  type PublishedText,
  type TextScope,
} from '@/lib/configured-text/core';

import { ClaimError, type Actor, type Authority, type Policy } from './types';

export type ClaimTextField = 'name' | 'employeeInstructions';
export interface ClaimTextOwner {
  companyId: string;
  categoryId: string;
  category: string;
  policyId: string;
  revision: number;
}
export interface ClaimDisplaySnapshot {
  schemaVersion: 1;
  owner: ClaimTextOwner;
  nameText: ClientText;
  instructionsText: ClientText | null;
}

/** Directly published by an authorized company administrator. Missing
 * translations fall back to the configured default; this does not claim an
 * independent translation review has taken place. */
export function publishDirectName(
  owner: ClaimTextOwner,
  name: string,
  translations: Partial<
    Record<'en' | 'zh' | 'bn' | 'ms' | 'th' | 'hi' | 'my' | 'ta', string>
  >
): PublishedText {
  const values = { ...translations, en: translations.en || name };
  const scope = claimTextScope(owner, 'name');
  return parsePublished(
    {
      schemaVersion: 1,
      status: 'published',
      scope,
      version: owner.revision,
      sourceDraftVersion: owner.revision,
      mode: 'localized',
      kind: 'label',
      languagePolicy: {
        companyId: owner.companyId,
        version: 1,
        defaultLocale: 'en',
        enabledClientLocales: Object.keys(values),
      },
      translations: values,
      canonicalText: null,
    },
    scope
  );
}
const ownerSchema = z
  .object({
    companyId: z.string(),
    categoryId: z.string(),
    category: z.string(),
    policyId: z.string(),
    revision: z.number().int().positive(),
  })
  .strict();
export function claimTextScope(
  owner: ClaimTextOwner,
  field: ClaimTextField
): TextScope {
  return {
    companyId: owner.companyId,
    entityType: 'claimCategory',
    entityId: owner.categoryId,
    entityRevision: owner.revision,
    field,
  };
}
const spec = (field: ClaimTextField) => ({
  mode: 'localized' as const,
  kind: field === 'name' ? ('label' as const) : ('description' as const),
});
export async function publishClaimTexts(
  authority: Authority,
  actor: Actor,
  owner: ClaimTextOwner,
  raw: { name: unknown; employeeInstructions?: unknown },
  legacyName: string
) {
  const guards: AtomicStep[] = [];
  const output: Partial<Record<ClaimTextField, PublishedText>> = {};
  let policyFingerprint: string | undefined;
  for (const field of ['name', 'employeeInstructions'] as const) {
    if (field === 'employeeInstructions' && raw[field] === undefined) continue;
    const scope = claimTextScope(owner, field);
    const authorityState = await authority.configurationText(actor, scope);
    if (
      !Array.isArray(authorityState.guards) ||
      !authorityState.guards.length ||
      !authorityState.guards.every(
        (step: any) =>
          step?.kind === 'guard' &&
          typeof step.column === 'string' &&
          step.table?.[step.column]?.notNull === true &&
          typeof step.require?.getSQL === 'function' &&
          typeof step.where?.getSQL === 'function'
      )
    )
      throw new ClaimError('CONFIGURED_TEXT_GUARDS_REQUIRED', 503);
    const policy = parseLanguagePolicy(authorityState.policy);
    if (policy.companyId !== actor.companyId)
      throw new ClaimError('CONFIGURED_TEXT_TENANT_MISMATCH', 403);
    const fingerprint = JSON.stringify(policy);
    if (policyFingerprint && policyFingerprint !== fingerprint)
      throw new ClaimError('CONFIGURED_TEXT_POLICY_CHANGED', 409);
    policyFingerprint = fingerprint;
    const draft = parseDraft(raw[field], scope, policy, spec(field));
    if (
      field === 'name' &&
      Object.values(draft.translations).some((text) => text!.length > 100)
    )
      throw new ClaimError('CONFIGURED_NAME_TOO_LONG');
    const published = publishText(draft, {
      scope,
      policy,
      spec: spec(field),
      expectedDraftVersion: authorityState.review.draftVersion,
      publicationVersion: owner.revision,
      review: authorityState.review,
    });
    if (
      field === 'name' &&
      legacyName !== published.translations[policy.defaultLocale]
    )
      throw new ClaimError('CONFIGURED_NAME_COMPATIBILITY_MISMATCH');
    output[field] = published;
    guards.push(...authorityState.guards);
  }
  if (!output.name) throw new ClaimError('CONFIGURED_TEXT_REQUIRED');
  return {
    nameText: output.name,
    instructionsText: output.employeeInstructions,
    guards,
  };
}
function storedText(
  raw: unknown,
  owner: ClaimTextOwner,
  field: ClaimTextField
): PublishedText {
  const value = parsePublished(raw, claimTextScope(owner, field));
  if (value.mode !== 'localized' || value.kind !== spec(field).kind)
    throw new ClaimError('CONFIGURED_TEXT_REGISTRY_MISMATCH');
  if (
    field === 'name' &&
    Object.values(value.translations).some((text) => text!.length > 100)
  )
    throw new ClaimError('CONFIGURED_NAME_TOO_LONG');
  return value;
}
export function snapshotFromPolicy(
  owner: ClaimTextOwner,
  p: Policy,
  legacyOnly = false
): ClaimDisplaySnapshot {
  const hasName = Object.prototype.hasOwnProperty.call(p, 'nameText');
  const hasInstructions = Object.prototype.hasOwnProperty.call(
    p,
    'instructionsText'
  );
  const snapshot: ClaimDisplaySnapshot = {
    schemaVersion: 1,
    owner: { ...owner },
    nameText: hasName
      ? storedText(p.nameText, owner, 'name')
      : legacyText(claimTextScope(owner, 'name'), p.name, owner.revision),
    instructionsText: hasInstructions
      ? storedText(p.instructionsText, owner, 'employeeInstructions')
      : null,
  };
  commonPolicy(snapshot);
  // Absence is the only legacy marker. Validate any present field before considering it.
  if (legacyOnly && (hasName || hasInstructions))
    throw new ClaimError('CONFIGURED_SNAPSHOT_REQUIRED', 409);
  return snapshot;
}
function commonPolicy(snapshot: ClaimDisplaySnapshot) {
  if (!snapshot.instructionsText) return;
  if (
    snapshot.nameText.schemaVersion !== snapshot.instructionsText.schemaVersion
  )
    throw new ClaimError('CONFIGURED_SNAPSHOT_POLICY_MISMATCH');
  if (
    snapshot.nameText.schemaVersion === 1 &&
    snapshot.instructionsText.schemaVersion === 1 &&
    JSON.stringify(parseLanguagePolicy(snapshot.nameText.languagePolicy)) !==
      JSON.stringify(
        parseLanguagePolicy(snapshot.instructionsText.languagePolicy)
      )
  )
    throw new ClaimError('CONFIGURED_SNAPSHOT_POLICY_MISMATCH');
}
export function parseClaimSnapshot(
  raw: unknown,
  expectedOwner: ClaimTextOwner
): ClaimDisplaySnapshot {
  const snapshot = z
    .object({
      schemaVersion: z.literal(1),
      owner: ownerSchema,
      nameText: z.unknown(),
      instructionsText: z.unknown().nullable(),
    })
    .strict()
    .parse(raw);
  if (
    Object.keys(snapshot.owner).some(
      (key) =>
        snapshot.owner[key as keyof ClaimTextOwner] !==
        expectedOwner[key as keyof ClaimTextOwner]
    )
  )
    throw new ClaimError('CONFIGURED_SNAPSHOT_SCOPE_MISMATCH', 403);
  // resolveText validates the entire shared ClientText schema including legacy originLocale=null.
  resolveText(
    snapshot.nameText as ClientText,
    claimTextScope(expectedOwner, 'name'),
    'und'
  );
  if (snapshot.instructionsText !== null)
    resolveText(
      snapshot.instructionsText as ClientText,
      claimTextScope(expectedOwner, 'employeeInstructions'),
      'und'
    );
  const validated: ClaimDisplaySnapshot = {
    ...snapshot,
    nameText:
      (snapshot.nameText as ClientText).schemaVersion === 1
        ? storedText(snapshot.nameText, expectedOwner, 'name')
        : (snapshot.nameText as ClientText),
    instructionsText:
      snapshot.instructionsText === null
        ? null
        : (snapshot.instructionsText as ClientText).schemaVersion === 1
          ? storedText(
              snapshot.instructionsText,
              expectedOwner,
              'employeeInstructions'
            )
          : (snapshot.instructionsText as ClientText),
  };
  commonPolicy(validated);
  return validated;
}
export function projectClaimText(
  snapshot: ClaimDisplaySnapshot,
  requestedLocale: string | undefined,
  viewerEpoch: string
) {
  const requested =
    requestedLocale ??
    (snapshot.nameText.schemaVersion === 1
      ? snapshot.nameText.languagePolicy.defaultLocale
      : 'und');
  const nameScope = claimTextScope(snapshot.owner, 'name');
  const nameResolution = resolveText(snapshot.nameText, nameScope, requested);
  const instructionScope = claimTextScope(
    snapshot.owner,
    'employeeInstructions'
  );
  const instructionsResolution = snapshot.instructionsText
    ? resolveText(snapshot.instructionsText, instructionScope, requested)
    : null;
  return {
    name: nameResolution.text,
    instructions: instructionsResolution?.text ?? null,
    nameText: snapshot.nameText,
    instructionsText: snapshot.instructionsText,
    nameResolution,
    instructionsResolution,
    cacheKeys: {
      name: localizedCacheKey(
        snapshot.nameText,
        nameScope,
        requested,
        viewerEpoch
      ),
      instructions: snapshot.instructionsText
        ? localizedCacheKey(
            snapshot.instructionsText,
            instructionScope,
            requested,
            viewerEpoch
          )
        : null,
    },
  };
}
export type ClaimDisplayProjection = ReturnType<typeof projectClaimText>;
export type { DraftText };
