'use client';

import type { SortingState } from '@tanstack/react-table';
import { Building2, CircleCheck, Clock3, Download, KeyRound, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import * as yup from 'yup';
import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTablePagination } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { DetailList, DetailsDrawer } from '@/components/shared/details-drawer';
import { FilterDropdown } from '@/components/shared/filter-dropdown';
import { SelectField, TextField } from '@/components/shared/form/form-fields';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Can } from '@/features/workspace/workspace-context';
import { formatArea, formatMoney, humanize } from '@/lib/format';
import { sampleUnits, type SampleUnit } from './sample-data';

const helper = dataTableColumns<SampleUnit>();

// Columns live at module scope (stable identity → no needless re-renders).
const columns = helper.columns([
  helper.accessor('unitNumber', {
    header: 'Unit',
    cell: (info) => <span className="font-medium">{info.getValue()}</span>,
  }),
  helper.accessor('tower', { header: 'Tower' }),
  helper.accessor('configuration', { header: 'Config', enableSorting: false }),
  helper.accessor('carpetArea', {
    header: 'Carpet area',
    cell: (info) => formatArea(info.getValue()),
    meta: { align: 'right' },
  }),
  helper.accessor('price', {
    header: 'Price',
    cell: (info) => formatMoney(info.getValue()),
    meta: { align: 'right' },
  }),
  helper.accessor('status', {
    header: 'Status',
    cell: (info) => <StatusBadge status={info.getValue()} />,
  }),
]);

const STATUS_OPTIONS = ['AVAILABLE', 'ON_HOLD', 'BOOKED', 'SOLD', 'BLOCKED'].map((value) => ({
  value,
  label: humanize(value),
}));

/** Demo-only schema; the real unit schema lives in @buildora/shared from Phase 6. */
const unitSchema = yup.object({
  unitNumber: yup.string().trim().required('Unit number is required').max(30),
  configuration: yup.string().required('Choose a configuration'),
  carpetArea: yup
    .string()
    .required('Carpet area is required')
    .matches(/^\d+(\.\d{1,3})?$/, 'Enter a number, e.g. 1050'),
  price: yup
    .string()
    .required('Price is required')
    .matches(/^\d+(\.\d{1,2})?$/, 'Enter an amount, e.g. 6500000'),
});

function sortUnits(units: SampleUnit[], sorting: SortingState): SampleUnit[] {
  const [sort] = sorting;
  if (!sort) return units;
  const key = sort.id as keyof SampleUnit;
  const numeric = key === 'carpetArea' || key === 'price';
  return [...units].sort((a, b) => {
    const cmp = numeric
      ? Number(a[key]) - Number(b[key])
      : String(a[key]).localeCompare(String(b[key]));
    return sort.desc ? -cmp : cmp;
  });
}

export function InventoryDemo() {
  const [search, setSearch] = useState('');
  const [statuses, setStatuses] = useState<string[]>([]);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'unitNumber', desc: false }]);
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<SampleUnit | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Simulates what the API will do server-side (filter → sort → page).
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return sortUnits(
      sampleUnits.filter(
        (u) =>
          (statuses.length === 0 || statuses.includes(u.status)) &&
          (!q ||
            u.unitNumber.toLowerCase().includes(q) ||
            u.configuration.toLowerCase().includes(q)),
      ),
      sorting,
    );
  }, [search, statuses, sorting]);
  const pageRows = filtered.slice(page * pageSize, (page + 1) * pageSize);

  const form = useYupForm(unitSchema, {
    defaultValues: { unitNumber: '', configuration: '', carpetArea: '', price: '' },
  });

  const counts = useMemo(
    () => ({
      total: sampleUnits.length,
      available: sampleUnits.filter((u) => u.status === 'AVAILABLE').length,
      onHold: sampleUnits.filter((u) => u.status === 'ON_HOLD').length,
      sold: sampleUnits.filter((u) => u.status === 'SOLD' || u.status === 'BOOKED').length,
    }),
    [],
  );

  const resetFilters =
    search || statuses.length > 0
      ? () => {
          setSearch('');
          setStatuses([]);
          setPage(0);
        }
      : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Properties & Inventory"
        description="Sunrise Heights · Towers A–C"
        actions={
          <>
            <Can permission="property.export">
              <Button variant="outline">
                <Download aria-hidden />
                Export
              </Button>
            </Can>
            <Can permission="property.create">
              <Button
                onClick={() => {
                  setCreateOpen(true);
                }}
              >
                <Plus aria-hidden />
                New unit
              </Button>
            </Can>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total units"
          value={String(counts.total)}
          icon={Building2}
          hint="3 towers"
        />
        <StatCard
          label="Available"
          value={String(counts.available)}
          icon={CircleCheck}
          delta={{ value: '4 this week', direction: 'down', positive: true }}
        />
        <StatCard
          label="On hold"
          value={String(counts.onHold)}
          icon={Clock3}
          hint="Expire within 24 h"
        />
        <StatCard
          label="Booked & sold"
          value={String(counts.sold)}
          icon={KeyRound}
          delta={{ value: '+12%', direction: 'up', positive: true }}
          hint="vs last month"
        />
      </div>

      <DataTable
        caption="Units in Sunrise Heights"
        columns={columns}
        data={pageRows}
        getRowId={(u) => u.id}
        sorting={sorting}
        onSortingChange={(s) => {
          setSorting(s);
          setPage(0);
        }}
        onRowClick={setSelected}
        emptyState={
          <EmptyState
            title="No units match these filters"
            description="Try a different search or clear the filters."
            {...(resetFilters
              ? {
                  action: (
                    <Button variant="outline" onClick={resetFilters}>
                      Clear filters
                    </Button>
                  ),
                }
              : {})}
          />
        }
        toolbar={
          <DataTableToolbar onReset={resetFilters}>
            <SearchInput
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(0);
              }}
              placeholder="Search unit or config…"
            />
            <FilterDropdown
              label="Status"
              options={STATUS_OPTIONS}
              selected={statuses}
              onChange={(v) => {
                setStatuses(v);
                setPage(0);
              }}
            />
          </DataTableToolbar>
        }
        footer={
          <DataTablePagination
            pageSize={pageSize}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(0);
            }}
            hasPrevious={page > 0}
            hasNext={(page + 1) * pageSize < filtered.length}
            onPrevious={() => {
              setPage((p) => p - 1);
            }}
            onNext={() => {
              setPage((p) => p + 1);
            }}
            summary={`${filtered.length} units`}
          />
        }
      />

      <DetailsDrawer
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={selected ? `Unit ${selected.unitNumber}` : ''}
        description={selected ? `${selected.project} · ${selected.tower}` : undefined}
        footer={
          selected?.status === 'ON_HOLD' ? (
            <Can permission="booking.cancel">
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirmOpen(true);
                }}
              >
                Release hold
              </Button>
            </Can>
          ) : undefined
        }
      >
        {selected ? (
          <DetailList
            items={[
              { label: 'Status', value: <StatusBadge status={selected.status} /> },
              { label: 'Type', value: selected.type },
              { label: 'Configuration', value: selected.configuration },
              { label: 'Carpet area', value: formatArea(selected.carpetArea) },
              {
                label: 'Price',
                value: <span className="tabular">{formatMoney(selected.price)}</span>,
              },
            ]}
          />
        ) : null}
      </DetailsDrawer>

      <ConfirmationDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        tone="danger"
        title="Release this hold?"
        description="The unit becomes available to other customers immediately. This is recorded in the audit log."
        confirmLabel="Release hold"
        confirmText={selected?.unitNumber ?? ''}
        onConfirm={async () => {
          await new Promise((r) => setTimeout(r, 500));
          toast.success(`Hold on ${selected?.unitNumber ?? 'unit'} released (demo)`);
          setSelected(null);
        }}
      />

      <FormDialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) form.reset();
        }}
        title="New unit"
        description="Add a unit to Sunrise Heights. You can set detailed pricing later."
        isSubmitting={form.formState.isSubmitting}
        submitLabel="Create unit"
        onSubmit={form.handleSubmit(async (values) => {
          await new Promise((r) => setTimeout(r, 600));
          toast.success(`Unit ${values.unitNumber} created (demo — not saved)`);
          setCreateOpen(false);
          form.reset();
        })}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            control={form.control}
            name="unitNumber"
            label="Unit number"
            required
            placeholder="A-1201"
          />
          <SelectField
            control={form.control}
            name="configuration"
            label="Configuration"
            required
            options={['1BHK', '2BHK', '3BHK', '4BHK'].map((c) => ({ value: c, label: c }))}
          />
          <TextField
            control={form.control}
            name="carpetArea"
            label="Carpet area (sq ft)"
            required
            inputMode="decimal"
            hint="RERA carpet area"
          />
          <TextField
            control={form.control}
            name="price"
            label="Base price (₹)"
            required
            inputMode="decimal"
          />
        </div>
      </FormDialog>
    </div>
  );
}
