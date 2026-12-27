'use client';

import { ArrowDown, ArrowUp, Megaphone, MoreHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { leadSourceInputSchema, type LeadSourceDto } from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { useCreateLeadSource, useLeadSources, useUpdateLeadSource } from './api';
import { applyFormError, errorText } from './errors';

const EMPTY: LeadSourceDto[] = [];

/** Display order: sortOrder, then name (the API's order, re-applied for safety). */
function ordered(sources: LeadSourceDto[]): LeadSourceDto[] {
  return [...sources].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'en-IN'),
  );
}

function SourceDialog({
  source,
  open,
  nextOrder,
  onClose,
}: {
  /** null = add a new source. */
  source: LeadSourceDto | null;
  open: boolean;
  nextOrder: number;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateLeadSource(orgId);
  const update = useUpdateLeadSource(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(leadSourceInputSchema, {
    values: {
      name: source?.name ?? '',
      isActive: source?.isActive ?? true,
      sortOrder: source?.sortOrder ?? nextOrder,
    },
  });

  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={source ? `Rename ${source.name}` : 'Add a lead source'}
      description={
        source
          ? 'Leads that already use this source show the new name.'
          : 'Where enquiries come from, e.g. “99acres”, “Diwali expo 2026”, “Hoarding — SG Highway”.'
      }
      submitLabel={source ? 'Save' : 'Add source'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (source) {
            await update.mutateAsync({ sourceId: source.id, input: values });
            toast.success('Source renamed');
          } else {
            const created = await create.mutateAsync(values);
            toast.success(`“${created.name}” added`);
          }
          close();
        } catch (e) {
          setFormError(applyFormError(form, e, 'Could not save the source.'));
        }
      })}
    >
      <TextField control={form.control} name="name" label="Name" required autoComplete="off" />
    </FormDialog>
  );
}

/** Settings → Lead sources: the list salespeople pick from when adding a lead. */
export function LeadSourcesSettings() {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canManage = useCan('crm.settings.manage');
  const sources = useLeadSources(orgId);
  const update = useUpdateLeadSource(orgId);
  const [dialog, setDialog] = useState<{ source: LeadSourceDto | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const list = ordered(sources.data ?? EMPTY);
  const nextOrder = Math.min(1000, list.reduce((max, s) => Math.max(max, s.sortOrder), 0) + 1);

  const save = async (changes: { source: LeadSourceDto; patch: Partial<LeadSourceDto> }[]) => {
    setSaving(true);
    try {
      for (const { source, patch } of changes) {
        await update.mutateAsync({
          sourceId: source.id,
          input: {
            name: patch.name ?? source.name,
            isActive: patch.isActive ?? source.isActive,
            sortOrder: patch.sortOrder ?? source.sortOrder,
          },
        });
      }
      return true;
    } catch (e) {
      toast.error(errorText(e, 'Could not save the change.'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  /** Swap with the neighbour, then number everything 1, 2, 3 … (only changed rows are saved). */
  const move = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    const a = list[index];
    const b = list[target];
    if (!a || !b) return;
    const next = [...list];
    next[index] = b;
    next[target] = a;
    const changes = next
      .map((source, i) => ({ source, patch: { sortOrder: i + 1 } }))
      .filter(({ source, patch }) => source.sortOrder !== patch.sortOrder);
    if (await save(changes)) toast.success(`“${a.name}” moved ${delta < 0 ? 'up' : 'down'}`);
  };

  const toggle = async (source: LeadSourceDto) => {
    if (await save([{ source, patch: { isActive: !source.isActive } }])) {
      toast.success(
        source.isActive
          ? `“${source.name}” is no longer offered for new leads`
          : `“${source.name}” is offered again`,
      );
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Lead sources"
        description="Where your enquiries come from. Salespeople choose one when they add a lead, and reports group leads by it."
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setDialog({ source: null });
              }}
              disabled={sources.isPending}
            >
              <Plus aria-hidden /> Add source
            </Button>
          ) : null
        }
      />
      {!canManage ? (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-[13px] text-muted-foreground">
          You can see the lead sources but not change them. Changes need the “Manage lead sources
          and CRM settings” permission.
        </p>
      ) : null}

      <section aria-label="Lead sources" className="overflow-hidden rounded-lg border bg-card">
        {sources.isPending ? (
          <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading lead sources">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : sources.isError ? (
          <ErrorState
            message={errorText(sources.error, 'Could not load the lead sources.')}
            onRetry={() => void sources.refetch()}
          />
        ) : list.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title="No lead sources yet"
            description="Add the channels your enquiries come from."
            action={
              canManage ? (
                <Button
                  onClick={() => {
                    setDialog({ source: null });
                  }}
                >
                  <Plus aria-hidden /> Add source
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ol className="divide-y" aria-busy={saving || undefined}>
            {list.map((source, index) => (
              <li key={source.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  {source.name}
                </span>
                <StatusBadge
                  status={source.isActive ? 'ACTIVE' : 'INACTIVE'}
                  label={source.isActive ? 'Active' : 'Inactive'}
                  tone={source.isActive ? 'success' : 'neutral'}
                />
                {canManage ? (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${source.name} up`}
                      disabled={saving || index === 0}
                      onClick={() => void move(index, -1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${source.name} down`}
                      disabled={saving || index === list.length - 1}
                      onClick={() => void move(index, 1)}
                    >
                      <ArrowDown />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Actions for ${source.name}`}
                          disabled={saving}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() => {
                            setDialog({ source });
                          }}
                        >
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void toggle(source)}>
                          {source.isActive ? 'Deactivate' : 'Activate'}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>
      <p className="text-xs text-muted-foreground">
        Inactive sources are hidden when adding leads; leads that already use them keep them.
        Sources are never deleted, so reports stay complete.
      </p>

      <SourceDialog
        open={dialog !== null}
        source={dialog?.source ?? null}
        nextOrder={nextOrder}
        onClose={() => {
          setDialog(null);
        }}
      />
    </div>
  );
}
