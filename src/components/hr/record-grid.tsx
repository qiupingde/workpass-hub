import { useEffect, useState } from 'react';

import { DataTable, type Column } from '@/components/data-table';

export function RecordGrid<T extends { id: string }>({
  rows,
  columns,
  emptyText,
  loading = false,
}: {
  rows: T[];
  columns: Column<T>[];
  emptyText: string;
  loading?: boolean;
}) {
  const [page, setPage] = useState(1);
  const size = 12;
  const rowKey = rows.map((row) => row.id).join('|');
  useEffect(() => {
    setPage(1);
  }, [rowKey]);
  const visiblePage = Math.min(
    page,
    Math.max(1, Math.ceil(rows.length / size))
  );
  return (
    <div className="hr-record-grid min-w-0">
      <DataTable
        data={rows.slice((visiblePage - 1) * size, visiblePage * size)}
        columns={columns}
        total={rows.length}
        page={visiblePage}
        pageSize={size}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        emptyText={emptyText}
        loading={loading}
      />
    </div>
  );
}
