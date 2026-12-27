'use client';

import {
  ArrowRightLeft,
  BadgeCheck,
  CalendarClock,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  StickyNote,
  Trash2,
  UserCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { Controller, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  ACTIVITY_DELETE_WINDOW_HOURS,
  CONTACT_ACTIVITY_TYPES,
  CRM_LABELS,
  MANUAL_ACTIVITY_TYPES,
  leadActivityInputSchema,
  type LeadActivityDto,
  type LeadActivityType,
  type LeadDto,
} from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { TextareaField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';
import { useDeleteActivity, useLeadActivities, useLogActivity } from './api';
import { applyFormError, errorText } from './errors';
import { DateTimeField } from './fields';
import { formatDateTime, formatWhen, useNow, useOrgTimeZone } from './time';

const EMPTY: LeadActivityDto[] = [];

const ICONS: Record<LeadActivityType, LucideIcon> = {
  NOTE: StickyNote,
  CALL: Phone,
  EMAIL: Mail,
  WHATSAPP: MessageCircle,
  MEETING: Users,
  STATUS_CHANGE: ArrowRightLeft,
  ASSIGNMENT: UserCheck,
  FOLLOW_UP: CalendarClock,
  SITE_VISIT: MapPin,
  CONVERSION: BadgeCheck,
};

const MANUAL = new Set<LeadActivityType>(MANUAL_ACTIVITY_TYPES);

const PLACEHOLDERS: Record<(typeof MANUAL_ACTIVITY_TYPES)[number], string> = {
  NOTE: 'Anything the team should know about this lead…',
  CALL: 'e.g. Spoke to Mr Shah — wants a 2BHK under ₹60L, will visit on Sunday',
  EMAIL: 'e.g. Sent the brochure and the Tower B price sheet',
  WHATSAPP: 'e.g. Shared floor plans and the site location on WhatsApp',
  MEETING: 'e.g. Met at the sales office with family; discussed payment plan',
};

/** Log a call, email, WhatsApp, meeting or note. Ctrl/⌘ + Enter saves. */
function LogActivityForm({ lead }: { lead: LeadDto }) {
  const { context } = useWorkspace();
  const timeZone = useOrgTimeZone();
  const log = useLogActivity(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const [earlier, setEarlier] = useState(false);
  const form = useYupForm(leadActivityInputSchema, {
    defaultValues: { type: 'NOTE', body: '', occurredAt: '' },
  });
  const type = useWatch({ control: form.control, name: 'type' });
  const movesToContacted = lead.status === 'NEW' && CONTACT_ACTIVITY_TYPES.includes(type);

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await log.mutateAsync({
        leadId: lead.id,
        input: {
          type: values.type,
          body: values.body,
          // Empty = now (the API fills it in).
          ...(values.occurredAt ? { occurredAt: values.occurredAt } : {}),
        },
      });
      toast.success(
        movesToContacted
          ? `${CRM_LABELS.activityType[values.type]} logged — lead moved to Contacted`
          : `${CRM_LABELS.activityType[values.type]} logged`,
      );
      form.reset({ type: values.type, body: '', occurredAt: '' });
      setEarlier(false);
    } catch (e) {
      setFormError(applyFormError(form, e, 'Could not log the activity.'));
    }
  });

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <form
      id="log-activity"
      tabIndex={-1}
      noValidate
      onSubmit={(e) => {
        void submit(e);
      }}
      onKeyDown={onKeyDown}
      className="space-y-3 border-b px-4 py-4 outline-none"
      aria-label="Log activity"
    >
      <Controller
        control={form.control}
        name="type"
        render={({ field }) => (
          <fieldset className="flex flex-wrap gap-1.5">
            <legend className="sr-only">Type of activity</legend>
            {MANUAL_ACTIVITY_TYPES.map((t) => {
              const Icon = ICONS[t];
              return (
                <label
                  key={t}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] transition-colors hover:bg-muted/60',
                    'has-checked:border-primary has-checked:bg-secondary has-checked:text-primary has-focus-visible:ring-2 has-focus-visible:ring-ring',
                  )}
                >
                  <input
                    type="radio"
                    name={field.name}
                    value={t}
                    checked={field.value === t}
                    onChange={() => {
                      field.onChange(t);
                    }}
                    className="sr-only"
                  />
                  <Icon aria-hidden className="size-3.5" />
                  {CRM_LABELS.activityType[t]}
                </label>
              );
            })}
          </fieldset>
        )}
      />
      <TextareaField
        control={form.control}
        name="body"
        label="What happened?"
        required
        rows={3}
        placeholder={PLACEHOLDERS[type]}
      />
      {earlier ? (
        <DateTimeField
          control={form.control}
          name="occurredAt"
          label="When it happened"
          timeZone={timeZone}
          hint="Leave empty for “just now”."
        />
      ) : null}
      {formError ? (
        <p
          role="alert"
          className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text"
        >
          {formError}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {!earlier ? (
            <button
              type="button"
              className="font-medium text-primary underline-offset-4 hover:underline"
              onClick={() => {
                setEarlier(true);
              }}
            >
              Happened earlier?
            </button>
          ) : null}
          {movesToContacted ? <span>This moves the new lead to “Contacted”.</span> : null}
          <span className="hidden sm:inline">Ctrl + Enter to save</span>
        </div>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Log {CRM_LABELS.activityType[type].toLowerCase()}
        </Button>
      </div>
    </form>
  );
}

function ActivityEntry({
  activity,
  canDelete,
  onDelete,
}: {
  activity: LeadActivityDto;
  canDelete: boolean;
  onDelete: () => void;
}) {
  const now = useNow();
  const timeZone = useOrgTimeZone();
  const Icon = ICONS[activity.type];
  const manual = MANUAL.has(activity.type);
  const label = CRM_LABELS.activityType[activity.type];
  return (
    <li className="flex gap-3 px-4 py-3">
      <span
        aria-hidden
        className={cn(
          'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full',
          manual ? 'bg-secondary text-primary' : 'bg-neutral-soft text-neutral-text',
        )}
      >
        <Icon className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-[13px]">
          <span className="font-medium">{label}</span>
          <span className="text-muted-foreground">
            {' · '}
            {activity.createdBy.name}
            {' · '}
            <time
              dateTime={activity.occurredAt}
              title={formatDateTime(activity.occurredAt, timeZone)}
            >
              {formatWhen(activity.occurredAt, now, timeZone)}
            </time>
          </span>
        </p>
        <p
          className={cn(
            'text-[13px] break-words whitespace-pre-wrap',
            !manual && 'text-muted-foreground',
          )}
        >
          {activity.body}
        </p>
      </div>
      {canDelete ? (
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0 text-muted-foreground hover:text-danger-text"
          aria-label={`Delete ${label.toLowerCase()} entry from ${formatDateTime(activity.occurredAt, timeZone)}`}
          onClick={onDelete}
        >
          <Trash2 />
        </Button>
      ) : null}
    </li>
  );
}

/**
 * The lead's history, newest first: what people logged and what the system recorded
 * (status changes, assignments, follow-ups, visits, conversion). Authors may delete
 * their own entries for a short while (the API decides, per entry).
 */
export function LeadTimeline({ lead, canLog }: { lead: LeadDto; canLog: boolean }) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const activities = useLeadActivities(orgId, lead.id);
  const remove = useDeleteActivity(orgId);
  const rows = useMemo(
    () => activities.data?.pages.flatMap((p) => p.data) ?? EMPTY,
    [activities.data],
  );
  const [deleting, setDeleting] = useState<LeadActivityDto | null>(null);

  return (
    <section aria-labelledby="lead-timeline-heading" className="min-w-0 rounded-lg border bg-card">
      <div className="border-b px-4 py-3">
        <h2 id="lead-timeline-heading" className="text-base font-medium">
          Activity
        </h2>
      </div>
      {canLog ? <LogActivityForm lead={lead} /> : null}
      {activities.isPending ? (
        <div className="space-y-3 p-4" aria-busy="true" aria-label="Loading activity">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : activities.isError ? (
        <ErrorState
          message={errorText(activities.error, 'Could not load the activity.')}
          onRetry={() => void activities.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={StickyNote}
          title="No activity yet"
          description={canLog ? 'Log the first call, message or note above.' : undefined}
        />
      ) : (
        <>
          <ol className="divide-y" aria-label="Activity, newest first">
            {rows.map((a) => (
              <ActivityEntry
                key={a.id}
                activity={a}
                canDelete={canLog && a.canDelete}
                onDelete={() => {
                  setDeleting(a);
                }}
              />
            ))}
          </ol>
          {activities.hasNextPage ? (
            <div className="border-t px-4 py-2.5 text-center">
              <Button
                variant="ghost"
                size="sm"
                disabled={activities.isFetchingNextPage}
                onClick={() => void activities.fetchNextPage()}
              >
                {activities.isFetchingNextPage ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : null}
                Show older activity
              </Button>
            </div>
          ) : null}
        </>
      )}

      <ConfirmationDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        tone="danger"
        title="Delete this entry?"
        description={`It disappears from the lead’s history. You can delete your own entries for ${ACTIVITY_DELETE_WINDOW_HOURS} hours after logging them.`}
        confirmLabel="Delete entry"
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await remove.mutateAsync({ leadId: lead.id, activityId: deleting.id });
            toast.success('Entry deleted');
          } catch (e) {
            toast.error(errorText(e, 'Could not delete the entry.'));
            throw e;
          }
        }}
      />
    </section>
  );
}
