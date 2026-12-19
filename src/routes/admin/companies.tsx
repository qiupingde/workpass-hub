import { useEffect, useState } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { Plus } from 'lucide-react';

import { apiGet, apiPost, type PageResult } from '@/lib/api-client';
import { formatDateTime } from '@/lib/time';
import { m } from '@/paraglide/messages.js';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { CopyButton } from './-copy-button';

// There is no public sign-up. The platform administrator creates each HR
// company together with its first company admin here; the admin then creates
// the company's staff accounts from the HR members tab.
interface Company {
  id: string;
  name: string;
  uen: string | null;
  createdAt: string | number;
  admins: string[];
  memberCount: number;
}

interface Provisioned {
  companyId: string;
  admin: {
    userId: string;
    email: string;
    created: boolean;
    initialPassword: string | null;
  };
}

const PAGE_SIZE = 20;
const emptyForm = {
  name: '',
  uen: '',
  cpfNumber: '',
  adminName: '',
  adminEmail: '',
};

function CompaniesPage() {
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [result, setResult] = useState<Provisioned | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => setPage(1), [debouncedSearch]);

  const query = useQuery({
    queryKey: ['admin-companies', page, debouncedSearch],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (debouncedSearch) params.set('search', debouncedSearch);
      return apiGet<PageResult<Company>>(`/api/admin/companies?${params}`);
    },
    placeholderData: keepPreviousData,
  });

  const create = useMutation({
    mutationFn: () =>
      apiPost<Provisioned>('/api/admin/companies', {
        name: form.name.trim(),
        uen: form.uen.trim(),
        cpfNumber: form.cpfNumber.trim(),
        admin: { name: form.adminName.trim(), email: form.adminEmail.trim() },
      }),
    onSuccess: async (data) => {
      setResult(data);
      await client.invalidateQueries({ queryKey: ['admin-companies'] });
    },
  });

  const close = () => {
    if (create.isPending) return;
    setOpen(false);
    setForm(emptyForm);
    setResult(null);
    create.reset();
  };

  const columns: Column<Company>[] = [
    { header: m['admin.companies.name'](), cell: (c) => c.name },
    { header: m['admin.companies.uen'](), cell: (c) => c.uen || '—' },
    {
      header: m['admin.companies.admins'](),
      cell: (c) => (
        <span className="text-sm break-all">{c.admins.join(', ') || '—'}</span>
      ),
    },
    { header: m['admin.companies.members'](), cell: (c) => c.memberCount },
    {
      header: m['admin.companies.created_at'](),
      cell: (c) => (
        <span className="text-muted-foreground text-sm">
          {formatDateTime(new Date(c.createdAt).toISOString())}
        </span>
      ),
    },
  ];

  const field = (
    key: keyof typeof emptyForm,
    label: string,
    type = 'text',
    required = false
  ) => (
    <label className="grid gap-2 text-sm">
      <span>{label}</span>
      <Input
        name={key}
        type={type}
        required={required}
        value={form[key]}
        disabled={create.isPending}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{m['admin.companies.title']()}</h1>
          <p className="text-muted-foreground">
            {m['admin.companies.description']()}
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus />
          {m['admin.companies.create']()}
        </Button>
      </div>

      <Card>
        <CardContent>
          <DataTable
            columns={columns}
            data={query.data?.items ?? []}
            total={query.data?.total ?? 0}
            page={page}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
            rowKey={(c) => c.id}
            emptyText={m['admin.companies.empty']()}
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder={m['admin.companies.search_placeholder']()}
            onRefresh={() => query.refetch()}
            loading={query.isFetching || query.isPending}
          />
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {result
                ? m['admin.companies.created_title']()
                : m['admin.companies.create']()}
            </DialogTitle>
            <DialogDescription>
              {result
                ? result.admin.created
                  ? m['admin.companies.created_help']()
                  : m['admin.companies.created_existing_help']()
                : m['admin.companies.create_help']()}
            </DialogDescription>
          </DialogHeader>
          {result ? (
            <dl
              className="grid gap-3 text-sm"
              data-testid="company-credentials"
            >
              <div>
                <dt className="text-muted-foreground">
                  {m['admin.companies.admin_email']()}
                </dt>
                <dd className="font-mono break-all">{result.admin.email}</dd>
              </div>
              {result.admin.initialPassword && (
                <div>
                  <dt className="text-muted-foreground">
                    {m['admin.companies.initial_password']()}
                  </dt>
                  <dd className="flex items-center gap-2">
                    <code
                      className="bg-muted rounded px-2 py-1 font-mono break-all"
                      data-testid="company-initial-password"
                    >
                      {result.admin.initialPassword}
                    </code>
                    <CopyButton value={result.admin.initialPassword} />
                  </dd>
                </div>
              )}
            </dl>
          ) : (
            <form
              id="company-provision-form"
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate();
              }}
            >
              {field('name', m['admin.companies.name'](), 'text', true)}
              {field('uen', m['admin.companies.uen']())}
              {field('cpfNumber', m['admin.companies.cpf_number']())}
              {field(
                'adminName',
                m['admin.companies.admin_name'](),
                'text',
                true
              )}
              {field(
                'adminEmail',
                m['admin.companies.admin_email'](),
                'email',
                true
              )}
              {create.error && (
                <p role="alert" className="text-destructive text-sm">
                  {create.error.message}
                </p>
              )}
            </form>
          )}
          <DialogFooter>
            {result ? (
              <Button onClick={close}>{m['admin.companies.done']()}</Button>
            ) : (
              <>
                <Button
                  variant="outline"
                  disabled={create.isPending}
                  onClick={close}
                >
                  {m['admin.companies.cancel']()}
                </Button>
                <Button
                  type="submit"
                  form="company-provision-form"
                  disabled={
                    create.isPending ||
                    !form.name.trim() ||
                    !form.adminName.trim() ||
                    !form.adminEmail.trim()
                  }
                >
                  {m['admin.companies.submit']()}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export const Route = createFileRoute('/admin/companies')({
  component: CompaniesPage,
});
