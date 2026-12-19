import { useState } from 'react';
import { ArrowRight, FileText, History, Upload } from 'lucide-react';

import type { HrPerson } from '@/config/hr/types';
import type { Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';

import { PolicySettings } from '../onboarding/PolicySettings';
import { t } from './helpers';
import { Badge, Panel } from './primitives';
import { ServerList, StatusFilter } from './server-list';
import type { WorkspaceState } from './state';
import type { ViewHelpersModel } from './view-helpers';

type Context = Pick<
  WorkspaceState,
  | 'can'
  | 'setPassportImport'
  | 'setOnboarding'
  | 'w'
  | 'tagFilter'
  | 'setTagFilter'
  | 'personTags'
  | 'showPerson'
  | 'search'
  | 'listAccessScope'
> &
  Pick<ViewHelpersModel, 'Add'>;

/** The people list pages, searches and role-scopes on the server (`list=people`). */
function PeopleList({
  companyId,
  accessScope,
  search,
  tagFilter,
  columns,
}: {
  companyId: string;
  accessScope: string | undefined;
  search: string;
  tagFilter: string[];
  columns: Column<HrPerson>[];
}) {
  const [status, setStatus] = useState('');
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <StatusFilter
          value={status}
          options={['prospect', 'active', 'inactive']}
          onChange={setStatus}
        />
      </div>
      <ServerList<HrPerson>
        list="people"
        companyId={companyId}
        accessScope={accessScope}
        search={search}
        filters={{ status, tagIds: [...tagFilter].sort().join(',') }}
        emptyText={t('emptyPeople')}
        columns={columns}
      />
    </>
  );
}
export function createPeople(ctx: Context) {
  const {
    can,
    setPassportImport,
    setOnboarding,
    Add,
    w,
    tagFilter,
    setTagFilter,
    personTags,
    showPerson,
    search,
    listAccessScope,
  } = ctx;
  const renderPeople = () => (
    <Panel
      title={t('people')}
      description={t('peopleHelp')}
      action={
        <div className="flex flex-wrap gap-2">
          {can('person.write') && can('record.write') && (
            <Button variant="outline" onClick={() => setPassportImport(true)}>
              <FileText />
              {t('passport.import')}
            </Button>
          )}
          {can('documents.write') && (
            <Button
              variant="outline"
              onClick={() => setOnboarding({ origin: 'ipa' })}
            >
              <Upload />
              {t('importIpa')}
            </Button>
          )}
          {can('person.write') && can('application.write') && (
            <Button variant="ghost" onClick={() => setOnboarding({})}>
              <History />
              {t('onboardingDrafts')}
            </Button>
          )}
          {can('person.write') && (
            <Add
              label="newPerson"
              onClick={() => setOnboarding({ origin: 'passport' })}
            />
          )}
        </div>
      }
    >
      {w?.company &&
        w.membership &&
        ['admin', 'hr'].includes(w.membership.role) &&
        can('person.write') &&
        can('application.write') && (
          <div className="mb-5">
            <PolicySettings key={w.company.id} companyId={w.company.id} />
          </div>
        )}
      {can('tag.read') && (w?.tags ?? []).length > 0 && (
        <div className="mb-5 space-y-2">
          <div className="flex flex-wrap gap-2">
            <span className="text-muted-foreground py-1 text-xs">
              {t('filterTags')}
            </span>
            {(w?.tags ?? [])
              .filter((tag) => !tag.archived)
              .map((tag) => (
                <button
                  key={tag.id}
                  className={
                    'rounded-full border px-3 py-1 text-xs ' +
                    (tagFilter.includes(tag.id)
                      ? 'border-primary bg-accent text-primary'
                      : 'bg-card')
                  }
                  aria-pressed={tagFilter.includes(tag.id)}
                  onClick={() =>
                    setTagFilter((old) =>
                      old.includes(tag.id)
                        ? old.filter((x) => x !== tag.id)
                        : [...old, tag.id]
                    )
                  }
                >
                  <span
                    className="mr-1.5 inline-block size-1.5 rounded-full"
                    style={{ backgroundColor: tag.color }}
                  />
                  {tag.name}
                </button>
              ))}
            {tagFilter.length > 0 && (
              <button
                className="hr-action text-xs"
                onClick={() => setTagFilter([])}
              >
                {t('reset')}
              </button>
            )}
          </div>
          <p className="text-muted-foreground text-[11px]">
            {t('tagsFilterHint')}
          </p>
        </div>
      )}
      <PeopleList
        companyId={w?.company?.id ?? ''}
        accessScope={can('person.read') ? listAccessScope : undefined}
        search={search}
        tagFilter={tagFilter}
        columns={[
          {
            header: t('field.fullName'),
            cell: (p) => (
              <button
                onClick={() => showPerson(p.id)}
                className="flex items-center gap-3 text-left"
              >
                <span className="bg-accent text-primary flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                  {p.fullName.slice(0, 2).toUpperCase()}
                </span>
                <span className="hr-action">
                  {p.fullName}
                  <span className="text-muted-foreground mt-1 block text-xs font-normal">
                    {p.occupation || t('dossier')}
                  </span>
                </span>
              </button>
            ),
          },
          { header: t('field.nationality'), cell: (p) => p.nationality || '—' },
          ...(can('tag.read')
            ? [
                {
                  header: t('tags'),
                  cell: (p: HrPerson) => {
                    const tags = personTags(p.id);
                    return tags.length ? (
                      <div className="flex max-w-48 flex-wrap gap-1">
                        {tags.map((tag) => (
                          <span
                            className="rounded border px-1.5 py-0.5 text-[10px]"
                            key={tag.id}
                            style={{
                              borderColor: tag.color + '55',
                              color: tag.color,
                            }}
                          >
                            {tag.name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      '—'
                    );
                  },
                },
              ]
            : []),
          {
            header: t('field.passportNumber'),
            cell: (p) => p.passportNumber || '—',
          },
          { header: t('field.fin'), cell: (p) => p.fin || '—' },
          {
            header: t('field.status'),
            cell: (p) => <Badge value={p.status} />,
          },
          { header: t('field.origin'), cell: (p) => t('status.' + p.origin) },
          {
            header: t('actions'),
            cell: (p) => (
              <button className="hr-action" onClick={() => showPerson(p.id)}>
                {t('openDossier')}
                <ArrowRight className="ml-1 inline size-3.5" />
              </button>
            ),
          },
        ]}
      />
    </Panel>
  );
  return { renderPeople };
}
export type PeopleModel = ReturnType<typeof createPeople>;
