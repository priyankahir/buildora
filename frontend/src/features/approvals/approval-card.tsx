'use client';

import { Check, Clock, ShieldX } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  APPROVAL_LABELS,
  approvalDecisionSchema,
  type ApprovalRequestDto,
  type ApprovalStepDto,
} from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { errorText, isInvalidState, isStaleWrite } from '@/features/customers/errors';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useDecideApproval } from './api';

export const APPROVAL_STALE = 'Someone else decided meanwhile. The latest state is now shown.';

const STEP_TONE: Record<ApprovalStepDto['status'], string> = {
  WAITING: 'border-border bg-background text-muted-foreground',
  PENDING: 'border-warning bg-warning-soft text-warning-text',
  APPROVED: 'border-success bg-success-soft text-success-text',
  REJECTED: 'border-danger bg-danger-soft text-danger-text',
  CANCELLED: 'border-border bg-muted text-muted-foreground',
};

/** The steps of a request, in order, with who decided each and when. */
export function ApprovalSteps({ approval }: { approval: ApprovalRequestDto }) {
  const { context } = useWorkspace();
  const timeZone = context.settings.timeZone;
  return (
    <ol aria-label="Approval steps" className="space-y-3">
      {approval.steps.map((step) => (
        <li key={step.stepNo} className="flex gap-3">
          <span
            aria-hidden
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-full border text-[12px] font-semibold tabular',
              STEP_TONE[step.status],
            )}
          >
            {step.status === 'APPROVED' ? <Check className="size-3.5" /> : step.stepNo}
          </span>
          <div className="min-w-0 flex-1 text-[13px]">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                <span className="sr-only">Step {step.stepNo}: </span>
                {step.approverLabel}
              </span>
              <StatusBadge
                status={step.status === 'PENDING' ? 'PENDING' : step.status}
                label={APPROVAL_LABELS.stepStatus[step.status]}
                tone={
                  step.status === 'WAITING' || step.status === 'CANCELLED' ? 'neutral' : undefined
                }
              />
            </p>
            {step.actedBy ? (
              <p className="mt-0.5 text-muted-foreground">
                {step.actedBy.name}
                {step.actedAt ? ` · ${formatDate(step.actedAt, { timeZone, withTime: true })}` : ''}
              </p>
            ) : null}
            {step.comment ? <p className="mt-1 break-words">“{step.comment}”</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function RejectDialog({
  open,
  approval,
  onClose,
}: {
  open: boolean;
  approval: ApprovalRequestDto;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const decide = useDecideApproval(context.organization.id, approval.entityType);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(approvalDecisionSchema, {
    values: { decision: 'REJECT', comment: '', version: approval.version },
    resetOptions: { keepDirtyValues: true },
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
      title={`Reject ${approval.entityLabel}`}
      description="Nothing changes. Say why, so it can be corrected and sent again."
      submitLabel="Reject"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await decide.mutateAsync({ requestId: approval.id, input: values });
          toast.success(`${approval.entityLabel} rejected`);
          close();
        } catch (e) {
          if (isStaleWrite(e) || isInvalidState(e)) {
            setFormError(isStaleWrite(e) ? APPROVAL_STALE : errorText(e, 'Could not reject.'));
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not reject.'));
          }
        }
      })}
    >
      <TextareaField
        control={form.control}
        name="comment"
        label="Reason"
        required
        hint="e.g. Recount the bags in bay 3 first"
      />
    </FormDialog>
  );
}

/**
 * An approval request on its document's page: where it stands, the steps, and Approve /
 * Reject when it is the member's turn (the API decides; `canAct` only shapes the screen).
 * `actions` holds the document's own buttons (e.g. Withdraw for the requester).
 */
export function ApprovalCard({
  approval,
  approveDescription,
  actions,
  onDecisionError,
}: {
  approval: ApprovalRequestDto;
  /** What approving the last step does, e.g. "Stock in this warehouse changes now." */
  approveDescription: string;
  actions?: ReactNode;
  /** Turns an error code of the document's own into a message (e.g. INSUFFICIENT_STOCK). */
  onDecisionError?: (e: unknown) => string | null;
}) {
  const { context } = useWorkspace();
  const decide = useDecideApproval(context.organization.id, approval.entityType);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const pending = approval.status === 'PENDING';
  const mine = approval.requestedBy.id === context.memberId;
  const current = approval.steps.find((s) => s.stepNo === approval.currentStep);
  const last = approval.currentStep === approval.steps.length;

  const explain = !pending
    ? null
    : mine
      ? 'You requested this, so someone else must approve or reject it.'
      : approval.canAct
        ? last
          ? approveDescription
          : 'Approving passes it to the next step.'
        : current
          ? `Waiting for: ${current.approverLabel}.`
          : null;

  return (
    <section
      aria-label="Approval"
      className={cn(
        'rounded-xl border p-4',
        pending ? 'border-warning/50 bg-warning-soft' : 'bg-card',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          className={cn(
            'flex items-center gap-2 font-medium',
            pending ? 'text-warning-text' : undefined,
          )}
        >
          {pending ? <Clock aria-hidden className="size-4" /> : null}
          {pending && approval.steps.length > 1
            ? `Waiting for approval — step ${String(approval.currentStep)} of ${String(approval.steps.length)}`
            : APPROVAL_LABELS.requestStatus[approval.status]}
        </p>
        <span className="text-[12px] text-muted-foreground">
          {approval.ruleName ? `Rule: ${approval.ruleName}` : 'Default approval'}
        </span>
      </div>
      {explain ? <p className="mt-1 text-[13px] text-muted-foreground">{explain}</p> : null}
      <div className="mt-3">
        <ApprovalSteps approval={approval} />
      </div>
      {(pending && approval.canAct) || actions ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {pending && approval.canAct ? (
            <>
              <Button
                onClick={() => {
                  setApproving(true);
                }}
              >
                <Check aria-hidden /> Approve
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setRejecting(true);
                }}
              >
                <ShieldX aria-hidden /> Reject
              </Button>
            </>
          ) : null}
          {actions}
        </div>
      ) : null}
      <ConfirmationDialog
        open={approving}
        onOpenChange={setApproving}
        title={`Approve ${approval.entityLabel}?`}
        description={
          last ? `${approveDescription} This cannot be undone.` : 'It moves on to the next step.'
        }
        confirmLabel="Approve"
        onConfirm={async () => {
          try {
            const result = await decide.mutateAsync({
              requestId: approval.id,
              input: { decision: 'APPROVE', version: approval.version },
            });
            toast.success(
              result.status === 'APPROVED'
                ? `${approval.entityLabel} approved`
                : `Step approved; ${approval.entityLabel} moves to the next step`,
            );
          } catch (e) {
            toast.error(
              isStaleWrite(e)
                ? APPROVAL_STALE
                : (onDecisionError?.(e) ?? errorText(e, 'Could not approve.')),
            );
            throw e;
          }
        }}
      />
      <RejectDialog
        open={rejecting}
        approval={approval}
        onClose={() => {
          setRejecting(false);
        }}
      />
    </section>
  );
}
