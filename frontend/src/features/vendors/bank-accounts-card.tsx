'use client';

import { Check, Eye, EyeOff, Landmark, Lock, Plus, ShieldX, Timer, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import * as yup from 'yup';
import {
  vendorBankAccountInputSchema,
  vendorBankDecisionSchema,
  type VendorBankAccountDto,
  type VendorDetailDto,
} from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { DetailCard } from '@/features/customers/detail-card';
import { errorText, isInvalidState, isStaleWrite } from '@/features/customers/errors';
import { useFocusReturn } from '@/features/customers/use-focus-return';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import {
  useCancelBankAccount,
  useDecideBankAccount,
  useRefreshVendor,
  useRequestBankAccount,
  useRevealBankAccount,
} from './api';
import { BankStatusBadge } from './vendor-badges';

/** How long a revealed account number stays on screen. */
export const ACCOUNT_REVEAL_SECONDS = 30;

const STALE =
  'Someone else changed these bank details meanwhile. The latest state is now shown: check it and try again.';

// ─── Enter a new account ─────────────────────────────────────────────────────────

/** The API schema plus a second entry of the number (checked here only, never sent). */
const bankFormSchema = vendorBankAccountInputSchema.shape({
  confirmAccountNumber: yup
    .string()
    .transform((v: string) => (typeof v === 'string' ? v.replace(/[\s-]/g, '') : v))
    .required('Enter the account number again')
    .oneOf([yup.ref('accountNumber')], 'The two account numbers do not match'),
});

const EMPTY_BANK_FORM = {
  accountHolderName: '',
  bankName: '',
  branch: null,
  ifsc: '',
  accountNumber: '',
  confirmAccountNumber: '',
};

function BankAccountFormDialog({
  open,
  vendor,
  onClose,
}: {
  open: boolean;
  vendor: VendorDetailDto;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const request = useRequestBankAccount(orgId);
  const refresh = useRefreshVendor(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(bankFormSchema, {
    defaultValues: { ...EMPTY_BANK_FORM, accountHolderName: vendor.legalName ?? vendor.name },
  });

  // Typed numbers must not linger in the form after the dialog closes.
  const close = () => {
    onClose();
    setFormError(null);
    form.reset({ ...EMPTY_BANK_FORM, accountHolderName: vendor.legalName ?? vendor.name });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={vendor.activeBankAccount ? 'Change bank account' : 'Add bank account'}
      description="The account is stored encrypted and shown masked. Payments can use it only after someone other than you approves it — check it against a cancelled cheque or bank letter."
      submitLabel="Send for approval"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await request.mutateAsync({
            vendorId: vendor.id,
            input: {
              accountHolderName: values.accountHolderName,
              bankName: values.bankName,
              branch: values.branch,
              ifsc: values.ifsc,
              accountNumber: values.accountNumber,
            },
          });
          toast.success('Bank account sent for approval');
          close();
        } catch (e) {
          if (isInvalidState(e)) {
            setFormError(errorText(e, 'These bank details cannot be entered now.'));
            await refresh(vendor.id);
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not save the bank account.'));
          }
        }
      })}
    >
      <TextField
        control={form.control}
        name="accountHolderName"
        label="Account holder name"
        required
        autoComplete="off"
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField control={form.control} name="bankName" label="Bank" required />
        <TextField control={form.control} name="branch" label="Branch" />
      </div>
      <TextField
        control={form.control}
        name="ifsc"
        label="IFSC"
        required
        placeholder="HDFC0001234"
        autoComplete="off"
        className="sm:max-w-60"
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="accountNumber"
          label="Account number"
          required
          inputMode="numeric"
          autoComplete="off"
        />
        <TextField
          control={form.control}
          name="confirmAccountNumber"
          label="Account number again"
          required
          inputMode="numeric"
          autoComplete="off"
        />
      </div>
    </FormDialog>
  );
}

// ─── Reject (reason required) ────────────────────────────────────────────────────

function RejectDialog({
  open,
  vendorId,
  account,
  onClose,
}: {
  open: boolean;
  vendorId: string;
  account: VendorBankAccountDto;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const decide = useDecideBankAccount(orgId);
  const refresh = useRefreshVendor(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(vendorBankDecisionSchema, {
    values: { decision: 'REJECT', reason: '', version: account.version },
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
      title="Reject bank account"
      description="Say what is wrong so the account can be entered again correctly."
      submitLabel="Reject"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await decide.mutateAsync({ vendorId, bankAccountId: account.id, input: values });
          toast.success('Bank account rejected');
          close();
        } catch (e) {
          if (isStaleWrite(e) || isInvalidState(e)) {
            setFormError(isStaleWrite(e) ? STALE : errorText(e, 'Could not reject.'));
            await refresh(vendorId);
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not reject the bank account.'));
          }
        }
      })}
    >
      <TextareaField
        control={form.control}
        name="reason"
        label="Reason"
        required
        hint="e.g. The name on the cancelled cheque does not match"
      />
    </FormDialog>
  );
}

// ─── Full number reveal ──────────────────────────────────────────────────────────

/**
 * Masked number with an audited "Show full number" (vendor.bank.approve only). The full
 * number lives only in this component's state: fetched with a mutation (never cached),
 * hidden after ACCOUNT_REVEAL_SECONDS or on "Hide", gone on unmount.
 */
function AccountNumber({
  vendorId,
  account,
  canReveal,
}: {
  vendorId: string;
  account: VendorBankAccountDto;
  canReveal: boolean;
}) {
  const { context } = useWorkspace();
  const reveal = useRevealBankAccount(context.organization.id);
  const [confirming, setConfirming] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  useFocusReturn(confirming, toggleRef);

  useEffect(() => {
    if (number === null) return;
    const timer = setTimeout(() => {
      setNumber(null);
    }, ACCOUNT_REVEAL_SECONDS * 1000);
    return () => {
      clearTimeout(timer);
    };
  }, [number]);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span aria-live="polite" aria-atomic="true" className="font-mono text-[13px]">
          {number ?? account.accountMasked}
          {number ? <span className="sr-only"> (full number, hidden again shortly)</span> : null}
        </span>
        {canReveal ? (
          <Button
            ref={toggleRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (number) setNumber(null);
              else setConfirming(true);
            }}
          >
            {number ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            {number ? 'Hide number' : 'Show full number'}
          </Button>
        ) : null}
      </div>
      {number ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Timer aria-hidden className="size-3.5" />
          Hidden automatically after {ACCOUNT_REVEAL_SECONDS} seconds. This view was recorded in the
          audit log.
        </p>
      ) : null}
      {canReveal ? (
        <ConfirmationDialog
          open={confirming}
          onOpenChange={setConfirming}
          title="Show the full account number?"
          description={
            <>
              <p>Viewing it is recorded in the audit log with your name and the time.</p>
              <p className="mt-2">
                It stays on screen for {ACCOUNT_REVEAL_SECONDS} seconds and is not saved on this
                device.
              </p>
            </>
          }
          confirmLabel="Show number"
          onConfirm={async () => {
            try {
              const result = await reveal.mutateAsync({ vendorId, bankAccountId: account.id });
              setNumber(result.accountNumber);
            } catch (e) {
              toast.error(errorText(e, 'Could not show the account number.'));
              throw e;
            } finally {
              reveal.reset();
            }
          }}
        />
      ) : null}
    </div>
  );
}

function AccountDetails({
  vendorId,
  account,
  canReveal,
}: {
  vendorId: string;
  account: VendorBankAccountDto;
  canReveal: boolean;
}) {
  return (
    <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2.5 text-[13px]">
      <dt className="text-muted-foreground">Account holder</dt>
      <dd className="break-words">{account.accountHolderName}</dd>
      <dt className="text-muted-foreground">Bank</dt>
      <dd>
        {account.bankName}
        {account.branch ? `, ${account.branch}` : ''}
      </dd>
      <dt className="text-muted-foreground">IFSC</dt>
      <dd className="font-mono">{account.ifsc}</dd>
      <dt className="text-muted-foreground">Account number</dt>
      <dd className="min-w-0">
        <AccountNumber
          key={`${account.id}:${String(account.version)}`}
          vendorId={vendorId}
          account={account}
          canReveal={canReveal}
        />
      </dd>
    </dl>
  );
}

// ─── Card ────────────────────────────────────────────────────────────────────────

/**
 * Bank details of a vendor: the approved account, a change waiting for approval
 * (approve / reject by someone other than the requester, or withdraw) and the history.
 */
export function BankAccountsCard({
  vendor,
  canManage,
  className,
}: {
  vendor: VendorDetailDto;
  /** The member manages every kind of this vendor (vendor-access rules on the API). */
  canManage: boolean;
  className?: string;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const timeZone = context.settings.timeZone;
  const decide = useDecideBankAccount(orgId);
  const cancel = useCancelBankAccount(orgId);
  const refresh = useRefreshVendor(orgId);
  const canApprove = useCan('vendor.bank.approve');
  const archived = vendor.archivedAt !== null;
  const active = vendor.bankAccounts.find((b) => b.status === 'ACTIVE') ?? null;
  const pending = vendor.bankAccounts.find((b) => b.status === 'PENDING') ?? null;
  const history = vendor.bankAccounts.filter(
    (b) => b.status !== 'ACTIVE' && b.status !== 'PENDING',
  );
  const isRequester = pending?.requestedBy.id === context.memberId;
  const canEnter = canManage && !archived && pending === null;
  const canDecide = canApprove && !archived && pending !== null && !isRequester;

  const [entering, setEntering] = useState(false);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const enterRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useFocusReturn(entering, enterRef, headingRef);
  useFocusReturn(approving, headingRef);
  useFocusReturn(rejecting, headingRef);
  useFocusReturn(withdrawing, headingRef);

  const day = (iso: string) => formatDate(iso, { timeZone });

  return (
    <DetailCard
      title="Bank account"
      description="Where payments to this vendor go"
      className={className}
      headingRef={headingRef}
      actions={
        canEnter ? (
          <Button
            ref={enterRef}
            variant="outline"
            size="sm"
            onClick={() => {
              setEntering(true);
            }}
          >
            <Plus aria-hidden /> {active ? 'Change account' : 'Add account'}
          </Button>
        ) : null
      }
    >
      <div className="space-y-5">
        {active ? (
          <div className="space-y-2">
            <AccountDetails vendorId={vendor.id} account={active} canReveal={canApprove} />
            <p className="text-xs text-muted-foreground">
              Approved
              {active.decidedBy ? ` by ${active.decidedBy.name}` : ''}
              {active.decidedAt ? ` on ${day(active.decidedAt)}` : ''} · entered by{' '}
              {active.requestedBy.name}
            </p>
          </div>
        ) : (
          <div className="flex items-start gap-2 text-[13px] text-muted-foreground">
            <Landmark aria-hidden className="mt-0.5 size-4 shrink-0" />
            <p>
              No approved bank account yet.
              {canEnter ? ' Add one and ask a colleague to approve it.' : ''}
            </p>
          </div>
        )}

        {pending ? (
          <section
            aria-label="Bank account change waiting for approval"
            className="space-y-3 rounded-md border border-warning/50 bg-warning-soft p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <BankStatusBadge status="PENDING" />
              <span className="text-xs text-muted-foreground">
                Entered by {pending.requestedBy.name} on {day(pending.requestedAt)}
              </span>
            </div>
            <AccountDetails vendorId={vendor.id} account={pending} canReveal={canApprove} />
            {isRequester ? (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                You entered this account, so someone else must approve it.
              </p>
            ) : !canApprove ? (
              <p className="text-xs text-muted-foreground">
                Waiting for someone allowed to approve vendor bank accounts.
              </p>
            ) : null}
            {canDecide || (canManage && !archived) ? (
              <div className="flex flex-wrap gap-2">
                {canDecide ? (
                  <>
                    <Button
                      size="sm"
                      onClick={() => {
                        setApproving(true);
                      }}
                    >
                      <Check aria-hidden /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-danger-text"
                      onClick={() => {
                        setRejecting(true);
                      }}
                    >
                      <ShieldX aria-hidden /> Reject
                    </Button>
                  </>
                ) : null}
                {canManage && !archived ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setWithdrawing(true);
                    }}
                  >
                    <Undo2 aria-hidden /> Withdraw
                  </Button>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {history.length > 0 ? (
          <div className="space-y-2 border-t pt-4">
            <h3 className="text-[13px] font-semibold">Earlier accounts</h3>
            <ul className="divide-y text-[13px]">
              {history.map((b) => (
                <li key={b.id} className="space-y-1 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {b.bankName} <span className="font-mono text-xs">{b.accountMasked}</span>
                    </span>
                    <BankStatusBadge status={b.status} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Entered by {b.requestedBy.name} on {day(b.requestedAt)}
                    {b.decidedBy && b.decidedAt
                      ? ` · ${b.status === 'CANCELLED' ? 'withdrawn' : 'decided'} by ${b.decidedBy.name} on ${day(b.decidedAt)}`
                      : ''}
                  </p>
                  {b.rejectionReason ? (
                    <p className="text-xs break-words whitespace-pre-wrap text-danger-text">
                      {b.rejectionReason}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {canEnter ? (
        <BankAccountFormDialog
          open={entering}
          vendor={vendor}
          onClose={() => {
            setEntering(false);
          }}
        />
      ) : null}
      {pending && canDecide ? (
        <>
          <RejectDialog
            open={rejecting}
            vendorId={vendor.id}
            account={pending}
            onClose={() => {
              setRejecting(false);
            }}
          />
          <ConfirmationDialog
            open={approving}
            onOpenChange={setApproving}
            title="Approve this bank account?"
            description={
              <>
                <p>
                  Confirm that you have checked the account holder, IFSC and full account number
                  against a cancelled cheque or a letter from the bank.
                </p>
                {active ? (
                  <p className="mt-2">
                    It replaces the current account ({active.bankName} {active.accountMasked}).
                  </p>
                ) : null}
              </>
            }
            confirmLabel="Approve account"
            onConfirm={async () => {
              try {
                await decide.mutateAsync({
                  vendorId: vendor.id,
                  bankAccountId: pending.id,
                  input: { decision: 'APPROVE', version: pending.version },
                });
                toast.success('Bank account approved');
              } catch (e) {
                toast.error(isStaleWrite(e) ? STALE : errorText(e, 'Could not approve.'));
                if (isStaleWrite(e) || isInvalidState(e)) {
                  await refresh(vendor.id);
                  return;
                }
                throw e;
              }
            }}
          />
        </>
      ) : null}
      {pending && canManage && !archived ? (
        <ConfirmationDialog
          open={withdrawing}
          onOpenChange={setWithdrawing}
          title="Withdraw this bank account change?"
          description="The account will not be used. It stays in the history as withdrawn."
          confirmLabel="Withdraw change"
          onConfirm={async () => {
            try {
              await cancel.mutateAsync({
                vendorId: vendor.id,
                bankAccountId: pending.id,
                input: { version: pending.version },
              });
              toast.success('Bank account change withdrawn');
            } catch (e) {
              toast.error(isStaleWrite(e) ? STALE : errorText(e, 'Could not withdraw.'));
              if (isStaleWrite(e) || isInvalidState(e)) {
                await refresh(vendor.id);
                return;
              }
              throw e;
            }
          }}
        />
      ) : null}
    </DetailCard>
  );
}
