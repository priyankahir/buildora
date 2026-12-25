'use client';

import { Loader2 } from 'lucide-react';
import type { FormEventHandler, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

interface FormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Usually form.handleSubmit(onValid). */
  onSubmit: FormEventHandler<HTMLFormElement>;
  isSubmitting?: boolean;
  submitLabel?: string;
  /** Form-level error (e.g. a 409 conflict) shown above the buttons. */
  formError?: string | null;
  size?: 'default' | 'lg';
  children: ReactNode;
}

/** Create/edit dialog. Cannot be dismissed while saving, so requests are never orphaned. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  onSubmit,
  isSubmitting = false,
  submitLabel = 'Save',
  formError,
  size = 'default',
  children,
}: FormDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!isSubmitting) onOpenChange(next);
      }}
    >
      <DialogContent
        className={cn(
          // Fits any viewport: header and buttons stay put, the fields scroll.
          'flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden',
          size === 'lg' ? 'sm:max-w-2xl' : 'sm:max-w-lg',
        )}
      >
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          {/* Keep DialogHeader's own right padding: it keeps long titles clear of the close button. */}
          <DialogHeader className="pb-4">
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {/* Small negative margin + padding so focus rings are not clipped by the scroll box. */}
          <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 py-1">
            <div className="grid gap-4">{children}</div>
          </div>
          <div className="pt-4">
            {formError ? (
              <p
                role="alert"
                className="mb-4 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text"
              >
                {formError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => {
                  onOpenChange(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {submitLabel}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
