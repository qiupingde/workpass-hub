import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { tDynamic } from '@/core/i18n/dynamic';
import { apiGet } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { ErrorNotice } from '../leave-workspace/common';
import type { CompanyMemory, LoginCompany } from './company-memory';

const text = (key: string) => tDynamic('hr.employeeLogin.' + key);

export function CompanyPicker({
  memory,
  selected,
  disabled,
  onSelect,
}: {
  memory: CompanyMemory;
  selected: LoginCompany | null;
  disabled: boolean;
  onSelect: (company: LoginCompany) => void;
}) {
  const [searching, setSearching] = useState(!selected);
  const [search, setSearch] = useState('');
  const [settledSearch, setSettledSearch] = useState('');
  useEffect(() => {
    if (selected?.id) setSearching(false);
  }, [selected?.id]);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledSearch(search.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [search]);
  const query = useQuery({
    queryKey: ['hr-login-companies', settledSearch],
    queryFn: ({ signal }) =>
      apiGet<{ items: LoginCompany[] }>(
        '/api/hr/mobile/companies?' +
          new URLSearchParams({ search: settledSearch }),
        { signal }
      ),
    enabled: searching && !disabled && settledSearch.length >= 2,
    retry: false,
    gcTime: 0,
  });
  const choose = (company: LoginCompany) => {
    onSelect({ id: company.id, name: company.name, code: company.code });
    setSearching(false);
    setSearch('');
  };
  return (
    <div className="space-y-4">
      {memory.companies.length > 0 && (
        <div className="space-y-2">
          <label
            htmlFor="employee-login-company"
            className="text-sm font-medium"
          >
            {text('rememberedCompanies')}
          </label>
          <select
            id="employee-login-company"
            value={selected?.id ?? ''}
            disabled={disabled}
            className="bg-background w-full min-w-0 rounded-md border px-3 py-2 text-sm"
            onChange={(event) => {
              const company = memory.companies.find(
                (item) => item.id === event.target.value
              );
              if (company) choose(company);
            }}
          >
            <option value="">{text('companyRequired')}</option>
            {selected &&
              !memory.companies.some((item) => item.id === selected.id) && (
                <option value={selected.id}>
                  {selected.name} · {selected.code}
                </option>
              )}
            {memory.companies.map((company) => (
              <option key={company.id} value={company.id}>
                {company.name} · {company.code}
              </option>
            ))}
          </select>
        </div>
      )}
      {selected && (
        <div className="bg-muted rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
          <p className="font-medium">{selected.name}</p>
          <p className="text-muted-foreground">{selected.code}</p>
        </div>
      )}
      {searching && (
        <div className="space-y-3">
          <label
            htmlFor="employee-company-search"
            className="block text-sm font-medium"
          >
            {text('searchCompany')}
          </label>
          <Input
            id="employee-company-search"
            value={search}
            maxLength={80}
            disabled={disabled}
            autoComplete="organization"
            onChange={(event) => setSearch(event.target.value)}
            aria-describedby="employee-company-search-help"
          />
          <p
            id="employee-company-search-help"
            className="text-muted-foreground text-xs leading-5"
          >
            {text('searchHelp')}
          </p>
          <ErrorNotice error={query.error} />
          {settledSearch.length >= 2 &&
            search.trim() === settledSearch &&
            (query.isFetching ? (
              <p role="status" className="text-sm">
                {tDynamic('hr.loading')}
              </p>
            ) : query.isSuccess ? (
              query.data.items.length ? (
                <div className="grid gap-2">
                  {query.data.items.map((company) => (
                    <Button
                      key={company.id}
                      type="button"
                      variant="outline"
                      disabled={disabled}
                      className="h-auto min-h-10 justify-start py-2 text-left [overflow-wrap:anywhere] whitespace-normal"
                      onClick={() => choose(company)}
                    >
                      <span className="min-w-0">
                        <span className="block">{company.name}</span>
                        <span className="text-muted-foreground block text-xs">
                          {company.code}
                        </span>
                      </span>
                    </Button>
                  ))}
                </div>
              ) : (
                <p role="status" className="text-sm">
                  {text('noResults')}
                </p>
              )
            ) : null)}
        </div>
      )}
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled}
          className="h-auto whitespace-normal"
          onClick={() => setSearching(true)}
        >
          {text('addCompany')}
        </Button>
      </div>
    </div>
  );
}
