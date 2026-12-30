'use client';

import { FileDown, Loader2 } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { downloadPdf } from './api';

/** The API's safe message, or a fallback for network/unknown errors. */
function apiMessage(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

interface PdfButtonProps {
  /** API path under /api/v1, e.g. `/organization/bookings/{id}/booking-form.pdf`. */
  path: string;
  /** Visible label ("Download receipt"). */
  label: string;
  /** Accessible name when the button shows only an icon (or needs more context). */
  ariaLabel?: string;
  /** Used when the server sends no file name. */
  fallbackName: string;
  /** Friendly error text (finance/booking helpers); defaults to the API's message. */
  errorText?: (e: unknown, fallback: string) => string;
  variant?: 'default' | 'outline' | 'ghost';
  size?: 'default' | 'sm' | 'icon-sm';
  iconOnly?: boolean;
}

/** Downloads a generated PDF (with a pending state); errors are shown as a toast. */
export function PdfButton({
  path,
  label,
  ariaLabel,
  fallbackName,
  errorText = apiMessage,
  variant = 'outline',
  size = 'default',
  iconOnly = false,
}: PdfButtonProps) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const download = useMutation({
    mutationFn: () => downloadPdf(orgId, path, fallbackName),
    onError: (e) => {
      toast.error(errorText(e, 'Could not create the PDF. Please try again.'));
    },
  });
  const Icon = download.isPending ? Loader2 : FileDown;
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      aria-label={ariaLabel ?? (iconOnly ? label : undefined)}
      title={iconOnly ? (ariaLabel ?? label) : undefined}
      aria-busy={download.isPending || undefined}
      disabled={download.isPending}
      onClick={() => {
        download.mutate();
      }}
    >
      <Icon aria-hidden className={download.isPending ? 'animate-spin' : undefined} />
      {iconOnly ? null : label}
    </Button>
  );
}
