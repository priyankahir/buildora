'use client';

import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  followUpCompleteSchema,
  followUpInputSchema,
  isoDateTime,
  siteVisitInputSchema,
  siteVisitUpdateSchema,
  type FollowUpDto,
  type LeadDto,
  type SiteVisitDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { useWorkspace } from '@/features/workspace/workspace-context';
import {
  useAssignableMembers,
  useCompleteFollowUp,
  useScheduleFollowUp,
  useScheduleSiteVisit,
  useUpdateSiteVisit,
} from './api';
import { applyFormError, errorText, isStaleError } from './errors';
import { CrmProjectField, DateTimeField, NullableSelectField, type Option } from './fields';
import { isOpenLead, useCrmAccess } from './permissions';
import { formatDateTime, useOrgTimeZone } from './time';

/** A time a moment ago counts as "now"; anything earlier is a mistake for a future task. */
const isPast = (iso: string) => Date.parse(iso) < Date.now() - 60_000;

const completeFormSchema = followUpCompleteSchema.shape({
  /** Optional: schedule the next follow-up in the same step. */
  nextDueAt: isoDateTime().optional(),
});

export type FollowUpAction = 'DONE' | 'CANCELLED';

/** Mark a pending follow-up done (with the outcome, and optionally the next one) or cancelled. */
export function CompleteFollowUpDialog({
  followUp,
  mode,
  onClose,
}: {
  followUp: FollowUpDto | null;
  mode: FollowUpAction;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const timeZone = useOrgTimeZone();
  const complete = useCompleteFollowUp(orgId);
  const scheduleNext = useScheduleFollowUp(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(completeFormSchema, {
    values: { status: mode, outcome: null, nextDueAt: '' },
  });
  const done = mode === 'DONE';
  const canScheduleNext = done && followUp !== null && isOpenLead(followUp.lead);

  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };

  return (
    <FormDialog
      open={followUp !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={done ? 'Mark follow-up done' : 'Cancel this follow-up'}
      description={
        followUp
          ? `${followUp.lead.fullName} · due ${formatDateTime(followUp.dueAt, timeZone)}`
          : undefined
      }
      submitLabel={done ? 'Mark done' : 'Mark as cancelled'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        if (!followUp) return;
        setFormError(null);
        const nextDueAt = canScheduleNext ? values.nextDueAt?.trim() : '';
        if (nextDueAt && isPast(nextDueAt)) {
          form.setError('nextDueAt', { type: 'manual', message: 'Choose a time in the future' });
          return;
        }
        try {
          await complete.mutateAsync({
            followUpId: followUp.id,
            input: { status: values.status, outcome: values.outcome },
          });
        } catch (e) {
          if (isStaleError(e)) {
            // Already done/cancelled by someone else: the list has been refreshed.
            toast.error(errorText(e, 'This follow-up was already updated.'));
            close();
          } else {
            setFormError(applyFormError(form, e, 'Could not update the follow-up.'));
          }
          return;
        }
        if (nextDueAt) {
          try {
            await scheduleNext.mutateAsync({
              leadId: followUp.lead.id,
              input: { dueAt: nextDueAt, note: null, assignedMemberId: null },
            });
            toast.success('Follow-up done — next one scheduled');
          } catch (e) {
            toast.error(
              `Follow-up done, but the next one was not scheduled: ${errorText(e, 'please try again.')}`,
            );
          }
        } else {
          toast.success(done ? 'Follow-up marked done' : 'Follow-up cancelled');
        }
        close();
      })}
    >
      <TextareaField
        control={form.control}
        name="outcome"
        label={done ? 'Outcome' : 'Reason (optional)'}
        placeholder={
          done
            ? 'e.g. Interested in a 3BHK, wants to visit on Sunday with family'
            : 'e.g. Customer asked to call after Diwali'
        }
      />
      {canScheduleNext ? (
        <DateTimeField
          control={form.control}
          name="nextDueAt"
          label="Next follow-up (optional)"
          timeZone={timeZone}
          quickPicks
        />
      ) : null}
    </FormDialog>
  );
}

/** Plan the next call/meeting with a lead. */
export function ScheduleFollowUpDialog({
  lead,
  open,
  onClose,
}: {
  lead: LeadDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const timeZone = useOrgTimeZone();
  const access = useCrmAccess();
  const schedule = useScheduleFollowUp(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(followUpInputSchema, {
    defaultValues: { dueAt: '', note: null, assignedMemberId: null },
  });
  const projectId = lead.project?.id ?? null;
  const canAssign = access.inProject(projectId, 'crm.lead.assign');
  const members = useAssignableMembers(orgId, projectId, open && canAssign);
  const ownerId = lead.assignedTo?.id ?? access.memberId;
  const memberOptions: Option[] = (members.data ?? [])
    .filter((m) => m.id !== ownerId)
    .map((m) => ({ value: m.id, label: m.name }));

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
      title="Schedule a follow-up"
      description={`With ${lead.fullName}. It appears in the follow-up list and on the dashboard of whoever does it.`}
      submitLabel="Schedule"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        if (isPast(values.dueAt)) {
          form.setError('dueAt', { type: 'manual', message: 'Choose a time in the future' });
          return;
        }
        try {
          await schedule.mutateAsync({ leadId: lead.id, input: values });
          toast.success('Follow-up scheduled');
          close();
        } catch (e) {
          setFormError(applyFormError(form, e, 'Could not schedule the follow-up.'));
        }
      })}
    >
      <DateTimeField
        control={form.control}
        name="dueAt"
        label="When"
        required
        timeZone={timeZone}
        quickPicks
      />
      <TextareaField
        control={form.control}
        name="note"
        label="What to discuss (optional)"
        placeholder="e.g. Share the price sheet for Tower B and confirm the visit"
      />
      {canAssign && members.isSuccess ? (
        <NullableSelectField
          control={form.control}
          name="assignedMemberId"
          label="Who follows up"
          options={memberOptions}
          noneLabel={lead.assignedTo ? `${lead.assignedTo.name} (lead owner)` : 'Me'}
        />
      ) : null}
    </FormDialog>
  );
}

/** Book a site visit for a lead (the lead moves to "Site visit scheduled" when earlier). */
export function ScheduleSiteVisitDialog({
  lead,
  open,
  onClose,
}: {
  lead: LeadDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const timeZone = useOrgTimeZone();
  const access = useCrmAccess();
  const schedule = useScheduleSiteVisit(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(siteVisitInputSchema, {
    values: { projectId: lead.project?.id ?? '', scheduledAt: '', conductedByMemberId: null },
    resetOptions: { keepDirtyValues: true },
  });
  const projectId = useWatch({ control: form.control, name: 'projectId' });
  const canListProjects = access.anywhere('project.view');
  // Choosing who shows the site needs the team list, which only assign/create holders get.
  const mayPickMember =
    access.inProject(projectId || null, 'crm.lead.assign') ||
    access.inProject(projectId || null, 'crm.lead.create');
  const members = useAssignableMembers(orgId, projectId || null, open && mayPickMember);
  const ownerId = lead.assignedTo?.id ?? access.memberId;
  const memberOptions: Option[] = (members.data ?? [])
    .filter((m) => m.id !== ownerId)
    .map((m) => ({ value: m.id, label: m.name }));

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
      title="Schedule a site visit"
      description={`${lead.fullName} visits the site. You can reschedule or record the outcome later.`}
      submitLabel="Schedule visit"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        if (isPast(values.scheduledAt)) {
          form.setError('scheduledAt', { type: 'manual', message: 'Choose a time in the future' });
          return;
        }
        try {
          await schedule.mutateAsync({ leadId: lead.id, input: values });
          toast.success('Site visit scheduled');
          close();
        } catch (e) {
          setFormError(applyFormError(form, e, 'Could not schedule the site visit.'));
        }
      })}
    >
      {canListProjects ? (
        <CrmProjectField
          control={form.control}
          name="projectId"
          label="Project"
          permission="project.view"
          current={lead.project}
          required
        />
      ) : lead.project ? (
        <p className="text-[13px]">
          Project: <span className="font-medium">{lead.project.name}</span>
        </p>
      ) : (
        <p className="rounded-md bg-warning-soft px-3 py-2 text-[13px] text-warning-text">
          This lead has no project, and you do not have access to the project list. Ask a manager to
          set the lead’s project first.
        </p>
      )}
      <DateTimeField
        control={form.control}
        name="scheduledAt"
        label="Date and time"
        required
        timeZone={timeZone}
        quickPicks
      />
      {mayPickMember && members.isSuccess ? (
        <NullableSelectField
          control={form.control}
          name="conductedByMemberId"
          label="Shown by"
          options={memberOptions}
          noneLabel={lead.assignedTo ? `${lead.assignedTo.name} (lead owner)` : 'Me'}
        />
      ) : null}
    </FormDialog>
  );
}

export type SiteVisitAction = 'COMPLETED' | 'NO_SHOW' | 'CANCELLED' | 'RESCHEDULE';

const VISIT_ACTION_TEXT: Record<
  SiteVisitAction,
  { title: string; submit: string; field: string; placeholder: string; done: string }
> = {
  COMPLETED: {
    title: 'Record the site visit',
    submit: 'Mark completed',
    field: 'Feedback',
    placeholder:
      'e.g. Liked the 12th-floor 3BHK, concerned about the parking; wants a revised quote',
    done: 'Site visit completed',
  },
  NO_SHOW: {
    title: 'Customer did not come',
    submit: 'Mark no-show',
    field: 'Note (optional)',
    placeholder: 'e.g. Phone switched off; try again tomorrow',
    done: 'Marked as no-show',
  },
  CANCELLED: {
    title: 'Cancel the site visit',
    submit: 'Mark as cancelled',
    field: 'Reason (optional)',
    placeholder: 'e.g. Customer travelling this week',
    done: 'Site visit cancelled',
  },
  RESCHEDULE: {
    title: 'Reschedule the site visit',
    submit: 'Reschedule',
    field: 'Note (optional)',
    placeholder: '',
    done: 'Site visit rescheduled',
  },
};

/** Complete / no-show / cancel / reschedule a scheduled site visit. */
export function SiteVisitUpdateDialog({
  visit,
  mode,
  onClose,
}: {
  visit: SiteVisitDto | null;
  mode: SiteVisitAction;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const timeZone = useOrgTimeZone();
  const update = useUpdateSiteVisit(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const text = VISIT_ACTION_TEXT[mode];
  const reschedule = mode === 'RESCHEDULE';
  const form = useYupForm(siteVisitUpdateSchema, {
    values: {
      status: reschedule ? 'SCHEDULED' : mode,
      scheduledAt: reschedule ? (visit?.scheduledAt ?? '') : undefined,
      feedback: visit?.feedback ?? null,
      version: visit?.version ?? 1,
    },
    resetOptions: { keepDirtyValues: true },
  });

  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };

  return (
    <FormDialog
      open={visit !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={text.title}
      description={
        visit
          ? `${visit.lead.fullName} · ${visit.project.name} · ${formatDateTime(visit.scheduledAt, timeZone)}`
          : undefined
      }
      submitLabel={text.submit}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        if (!visit) return;
        setFormError(null);
        if (reschedule) {
          if (!values.scheduledAt) {
            form.setError('scheduledAt', { type: 'manual', message: 'Choose a date and time' });
            return;
          }
          if (isPast(values.scheduledAt)) {
            form.setError('scheduledAt', {
              type: 'manual',
              message: 'Choose a time in the future',
            });
            return;
          }
        }
        try {
          await update.mutateAsync({
            siteVisitId: visit.id,
            input: {
              status: values.status,
              ...(reschedule && values.scheduledAt ? { scheduledAt: values.scheduledAt } : {}),
              feedback: values.feedback,
              version: visit.version,
            },
          });
          toast.success(text.done);
          close();
        } catch (e) {
          if (isStaleError(e)) {
            // Changed by someone else meanwhile: the lists now show the current state.
            toast.error(errorText(e, 'This visit was already updated.'));
            close();
          } else {
            setFormError(applyFormError(form, e, 'Could not update the site visit.'));
          }
        }
      })}
    >
      {reschedule ? (
        <DateTimeField
          control={form.control}
          name="scheduledAt"
          label="New date and time"
          required
          timeZone={timeZone}
          quickPicks
        />
      ) : null}
      <TextareaField
        control={form.control}
        name="feedback"
        label={text.field}
        placeholder={text.placeholder || undefined}
      />
    </FormDialog>
  );
}
