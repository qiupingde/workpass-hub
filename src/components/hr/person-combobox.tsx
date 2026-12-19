import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronsUpDown, Search } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface PersonOption {
  value: string;
  label: string;
  description?: string;
  searchText?: string;
  tags?: string[];
}
/** Search operates only on the permission-filtered options provided by the server. */
export function PersonCombobox({
  value,
  onChange,
  options,
  label,
  id,
  disabled = false,
  required = false,
  placeholder,
  emptyText,
  limitText,
  onBlur,
  onSearchChange,
  selectedOption,
  hasMore = false,
  loadingText,
  pagination,
}: {
  value: string;
  onChange: (value: string) => void;
  options: PersonOption[];
  label: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder: string;
  emptyText: string;
  limitText: string;
  onBlur?: () => void;
  onSearchChange?: (query: string) => void;
  selectedOption?: PersonOption;
  hasMore?: boolean;
  loadingText?: string;
  pagination?: {
    page: number;
    previousText: string;
    nextText: string;
    onPageChange: (page: number) => void;
  };
}) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const listId = inputId + '-list';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const selected =
    options.find((o) => o.value === value) ??
    (selectedOption?.value === value ? selectedOption : undefined);
  const normalise = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase()
      .trim();
  const matching = useMemo(() => {
    if (onSearchChange) return options;
    const words = normalise(query).split(/\s+/).filter(Boolean);
    return options.filter((o) =>
      words.every((word) =>
        normalise(
          [o.label, o.description, o.searchText, ...(o.tags ?? [])]
            .filter(Boolean)
            .join(' ')
        ).includes(word)
      )
    );
  }, [options, query, onSearchChange]);
  const visible = matching.slice(0, 50);
  useEffect(() => {
    setActive(0);
  }, [pagination?.page]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false);
        onBlur?.();
      }
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open, onBlur]);
  useEffect(() => {
    if (open)
      document
        .getElementById(listId + '-' + active)
        ?.scrollIntoView({ block: 'nearest' });
  }, [active, listId, open]);
  const choose = (option: PersonOption) => {
    onChange(option.value);
    setOpen(false);
    setQuery('');
    onSearchChange?.('');
    onBlur?.();
    input.current?.focus();
  };
  return (
    <div
      ref={root}
      className="relative min-w-0"
      onBlur={(e) => {
        if (
          pagination &&
          !root.current?.contains(e.relatedTarget as Node | null)
        ) {
          setOpen(false);
          onBlur?.();
        }
      }}
    >
      <div
        className={
          'bg-card flex min-h-10 items-center gap-2 rounded-lg border px-3 ' +
          (open ? 'border-primary ring-primary/10 ring-2' : 'border-input') +
          (disabled ? ' opacity-60' : '')
        }
      >
        <Search className="text-muted-foreground size-4 shrink-0" />
        <Input
          ref={input}
          id={inputId}
          role="combobox"
          aria-label={label}
          aria-busy={!!loadingText}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-required={required}
          aria-activedescendant={
            open && visible.length ? listId + '-' + active : undefined
          }
          disabled={disabled}
          value={open ? query : (selected?.label ?? '')}
          placeholder={selected?.label ?? placeholder}
          className="placeholder:text-muted-foreground h-10 w-full min-w-0 border-0 bg-transparent p-0 text-sm shadow-none outline-none focus-visible:ring-0"
          autoComplete="off"
          onFocus={() => {
            setOpen(true);
            setQuery('');
            onSearchChange?.('');
            setActive(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            onSearchChange?.(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((i) =>
                Math.max(0, Math.min(i + 1, visible.length - 1))
              );
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter' && open) {
              e.preventDefault();
              if (visible[active]) choose(visible[active]);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            } else if (e.key === 'Tab') {
              if (!pagination) {
                setOpen(false);
                onBlur?.();
              }
            }
          }}
        />
        <ChevronsUpDown
          aria-hidden="true"
          className="text-muted-foreground size-4 shrink-0"
        />
      </div>
      {selected?.description && !open && (
        <p className="text-muted-foreground mt-1 truncate text-[11px]">
          {selected.description}
        </p>
      )}
      {open && !disabled && (
        <div className="absolute inset-x-0 top-full z-[80] mt-1 overflow-hidden rounded-lg border bg-white text-slate-800 shadow-lg">
          <div
            id={listId}
            role="listbox"
            aria-label={label}
            aria-busy={!!loadingText}
            className="max-h-60 overflow-y-auto overscroll-contain py-1"
          >
            {visible.map((o, i) => (
              <Button
                id={listId + '-' + i}
                key={o.value}
                type="button"
                variant="ghost"
                role="option"
                tabIndex={-1}
                aria-selected={o.value === value}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o)}
                className={
                  'flex h-auto min-h-10 w-full items-start justify-start gap-2 rounded-none border-0 px-3 py-2.5 text-left whitespace-normal ' +
                  (active === i ? 'bg-teal-50' : 'hover:bg-slate-50')
                }
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{o.label}</div>
                  {o.description && (
                    <div className="mt-1 truncate text-xs text-slate-500">
                      {o.description}
                    </div>
                  )}
                  {o.tags?.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {o.tags.slice(0, 4).map((tag) => (
                        <span
                          className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600"
                          key={tag}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                {o.value === value && (
                  <Check className="mt-1 size-4 shrink-0 text-teal-700" />
                )}
              </Button>
            ))}
            {!visible.length && (
              <p className="px-3 py-5 text-sm text-slate-500">
                {loadingText ?? emptyText}
              </p>
            )}
          </div>
          {(matching.length > 50 || hasMore) && (
            <p className="border-t bg-slate-50 px-3 py-2 text-xs text-slate-500">
              {limitText}
            </p>
          )}
          {pagination && (pagination.page > 1 || hasMore) && (
            <div className="flex items-center justify-between gap-2 border-t px-2 py-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pagination.page <= 1 || !!loadingText}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pagination.onPageChange(pagination.page - 1)}
              >
                {pagination.previousText}
              </Button>
              <span className="text-muted-foreground text-xs">
                {pagination.page}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!hasMore || !!loadingText}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pagination.onPageChange(pagination.page + 1)}
              >
                {pagination.nextText}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
