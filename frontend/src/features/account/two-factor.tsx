'use client';

import { Check, Copy, Download, Loader2, ShieldCheck, ShieldOff } from 'lucide-react';
import QRCode from 'qrcode';
import { useState } from 'react';
import { toast } from 'sonner';
import { mfaConfirmSchema, mfaSensitiveActionSchema } from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useBeginMfaSetup,
  useConfirmMfa,
  useDisableMfa,
  useMfaStatus,
  useRegenerateRecoveryCodes,
} from '@/features/auth/api';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { SettingsCard } from './settings-card';

/** Recovery codes, shown exactly once, with copy and download. */
export function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  const textBlob = `Buildora recovery codes\nEach code works once. Keep them somewhere safe.\n\n${codes.join('\n')}\n`;
  return (
    <div className="space-y-3">
      <ul
        aria-label="Recovery codes"
        className="grid grid-cols-2 gap-2 rounded-md border bg-muted/40 p-3 font-mono text-sm"
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void navigator.clipboard.writeText(codes.join('\n')).then(() => {
              setCopied(true);
              toast.success('Recovery codes copied');
            });
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} Copy
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([textBlob], { type: 'text/plain' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = 'buildora-recovery-codes.txt';
            link.click();
            URL.revokeObjectURL(url);
          }}
        >
          <Download aria-hidden /> Download
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Use a recovery code if you lose your phone. Each code works once. They will not be shown
        again.
      </p>
    </div>
  );
}

type SetupState =
  { step: 'scan'; secret: string; qr: string } | { step: 'codes'; codes: string[] } | null;

/** Turn on: scan the QR code, enter the first code, save the recovery codes. */
function SetupDialog({
  state,
  onChange,
}: {
  state: SetupState;
  onChange: (s: SetupState) => void;
}) {
  const confirm = useConfirmMfa();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(mfaConfirmSchema, { defaultValues: { code: '' } });

  if (state?.step === 'codes') {
    return (
      <Dialog open onOpenChange={() => undefined}>
        <DialogContent className="sm:max-w-lg" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Save your recovery codes</DialogTitle>
            <DialogDescription>
              Two-factor authentication is on. Store these codes in a safe place now.
            </DialogDescription>
          </DialogHeader>
          <RecoveryCodes codes={state.codes} />
          <DialogFooter>
            <Button onClick={() => onChange(null)}>I have saved my codes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <FormDialog
      open={state?.step === 'scan'}
      onOpenChange={(open) => {
        if (!open) {
          onChange(null);
          form.reset();
          setFormError(null);
        }
      }}
      title="Turn on two-factor authentication"
      description="Scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…), then enter the 6-digit code it shows."
      submitLabel="Turn on"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async ({ code }) => {
        setFormError(null);
        try {
          const result = await confirm.mutateAsync(code);
          form.reset();
          onChange({ step: 'codes', codes: result.codes });
        } catch (e) {
          setFormError(e instanceof ApiError ? e.message : 'Could not turn on two-factor.');
        }
      })}
    >
      {state?.step === 'scan' ? (
        <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          {/* eslint-disable-next-line @next/next/no-img-element -- local data: URL, no optimisation needed */}
          <img
            src={state.qr}
            alt="QR code for your authenticator app"
            width={176}
            height={176}
            className="rounded-md border bg-white p-2"
          />
          <div className="space-y-2 text-[13px]">
            <p className="text-muted-foreground">Can’t scan? Enter this key in the app:</p>
            <code className="block break-all rounded bg-muted px-2 py-1.5 font-mono text-xs">
              {state.secret.replace(/(.{4})/g, '$1 ').trim()}
            </code>
          </div>
        </div>
      ) : null}
      <TextField
        control={form.control}
        name="code"
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
      />
    </FormDialog>
  );
}

type SensitiveAction = 'disable' | 'regenerate' | null;

/** Turning off or replacing recovery codes needs the password and a current code. */
function SensitiveActionDialog({
  action,
  onClose,
  onCodes,
}: {
  action: SensitiveAction;
  onClose: () => void;
  onCodes: (codes: string[]) => void;
}) {
  const disable = useDisableMfa();
  const regenerate = useRegenerateRecoveryCodes();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(mfaSensitiveActionSchema, { defaultValues: { password: '', code: '' } });
  const isDisable = action === 'disable';

  return (
    <FormDialog
      open={action !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
          form.reset();
          setFormError(null);
        }
      }}
      title={isDisable ? 'Turn off two-factor authentication?' : 'Create new recovery codes?'}
      description={
        isDisable
          ? 'Your account will be protected by your password only. Organizations that require two-factor will block access.'
          : 'Your current recovery codes stop working immediately.'
      }
      submitLabel={isDisable ? 'Turn off' : 'Create new codes'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (isDisable) {
            await disable.mutateAsync(values);
            toast.success('Two-factor authentication turned off');
          } else {
            onCodes((await regenerate.mutateAsync(values)).codes);
          }
          form.reset();
          onClose();
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(e instanceof ApiError ? e.message : 'Something went wrong.');
          }
        }
      })}
    >
      <TextField
        control={form.control}
        name="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        required
      />
      <TextField
        control={form.control}
        name="code"
        label="Code from your authenticator app"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
      />
    </FormDialog>
  );
}

/** Account → Two-factor authentication. Also shown by the workspace gate when an org requires it. */
export function TwoFactorCard({ headingLevel = 'h3' }: { headingLevel?: 'h2' | 'h3' } = {}) {
  const status = useMfaStatus();
  const begin = useBeginMfaSetup();
  const [setup, setSetup] = useState<SetupState>(null);
  const [action, setAction] = useState<SensitiveAction>(null);
  const [freshCodes, setFreshCodes] = useState<string[] | null>(null);

  const startSetup = async () => {
    try {
      const { secret, otpauthUri } = await begin.mutateAsync();
      // Rendered in the browser: the secret is never sent to a QR-code service.
      const qr = await QRCode.toDataURL(otpauthUri, { margin: 1, width: 352 });
      setSetup({ step: 'scan', secret, qr });
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start the setup.');
    }
  };

  return (
    <SettingsCard
      title="Two-factor authentication"
      description="An extra sign-in step using an authenticator app on your phone."
      headingLevel={headingLevel}
    >
      <div>
        {status.isPending ? (
          <Skeleton className="h-12" />
        ) : status.isError ? (
          <ErrorState onRetry={() => void status.refetch()} />
        ) : status.data.enabled ? (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-3">
              <ShieldCheck aria-hidden className="mt-0.5 size-5 text-success-text" />
              <div>
                <p className="font-medium">On</p>
                <p className="text-[13px] text-muted-foreground">
                  Since {formatDate(status.data.enabledAt)} · {status.data.recoveryCodesRemaining}{' '}
                  recovery code
                  {status.data.recoveryCodesRemaining === 1 ? '' : 's'} left
                </p>
                {status.data.recoveryCodesRemaining <= 3 ? (
                  <p className="text-[13px] text-warning-text">
                    Running low on recovery codes. Create new ones.
                  </p>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setAction('regenerate')}>
                New recovery codes
              </Button>
              <Button variant="outline" size="sm" onClick={() => setAction('disable')}>
                Turn off
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-3">
              <ShieldOff aria-hidden className="mt-0.5 size-5 text-muted-foreground" />
              <div>
                <p className="font-medium">Off</p>
                <p className="text-[13px] text-muted-foreground">
                  Protect your account with a code from your phone in addition to your password.
                </p>
              </div>
            </div>
            <Button size="sm" onClick={() => void startSetup()} disabled={begin.isPending}>
              {begin.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Turn on
            </Button>
          </div>
        )}
      </div>

      <SetupDialog state={setup} onChange={setSetup} />
      <SensitiveActionDialog
        action={action}
        onClose={() => setAction(null)}
        onCodes={setFreshCodes}
      />
      <Dialog
        open={freshCodes !== null}
        onOpenChange={(open) => {
          if (!open) setFreshCodes(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Your new recovery codes</DialogTitle>
            <DialogDescription>The old codes no longer work.</DialogDescription>
          </DialogHeader>
          {freshCodes ? <RecoveryCodes codes={freshCodes} /> : null}
          <DialogFooter>
            <Button onClick={() => setFreshCodes(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsCard>
  );
}
