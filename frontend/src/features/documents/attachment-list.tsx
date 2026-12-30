'use client';

import { Download, FileImage, FileText, Loader2, Paperclip, Trash2, Upload } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import {
  CATEGORY_ENTITY,
  checkUpload,
  UPLOAD_EXTENSIONS,
  UPLOAD_RULES,
  type DocumentCategory,
  type DocumentDto,
} from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DetailCard } from '@/features/customers/detail-card';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import {
  useDeleteDocument,
  useDocuments,
  useDownloadDocument,
  useUploadDocument,
  type UploadPhase,
} from './api';
import { formatFileSize } from './files';

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

const PHASE_LABEL: Record<UploadPhase, string> = {
  idle: 'Upload file',
  sending: 'Uploading…',
  checking: 'Checking file…',
};

/** `accept` for the file picker: the category's types and extensions. */
export function acceptFor(category: DocumentCategory): string {
  const rule = UPLOAD_RULES[category];
  return [
    ...rule.contentTypes,
    ...rule.contentTypes.flatMap((t) => UPLOAD_EXTENSIONS[t].map((e) => `.${e}`)),
  ].join(',');
}

/** What the category accepts, in words: "PDF, JPG, JPEG, PNG or WEBP up to 10 MB". */
export function rulesText(category: DocumentCategory): string {
  const rule = UPLOAD_RULES[category];
  const names = rule.contentTypes.flatMap((t) => UPLOAD_EXTENSIONS[t]).map((e) => e.toUpperCase());
  const list =
    names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)!}` : names[0]!;
  return `${list} up to ${Math.round(rule.maxBytes / (1024 * 1024))} MB`;
}

/**
 * Picks a file, checks it locally (type, name, size) and uploads it; `checkUpload` problems
 * are shown inline without any request. Use `useUploadDocument` for the request itself.
 */
export function UploadButton({
  category,
  entityId,
  label = 'Upload file',
  disabled,
  onError,
  onUploaded,
}: {
  category: DocumentCategory;
  entityId: string | null;
  label?: string;
  disabled?: boolean;
  onError: (message: string | null) => void;
  onUploaded?: (doc: DocumentDto) => void;
}) {
  const { context } = useWorkspace();
  const upload = useUploadDocument(context.organization.id);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Allow picking the same file again after a problem.
    e.target.value = '';
    if (!file) return;
    const problem = checkUpload(category, file);
    onError(problem);
    if (problem) return;
    upload.mutate(
      { category, entityId, file },
      {
        onSuccess: (doc) => {
          toast.success(`${doc.fileName} uploaded`);
          onUploaded?.(doc);
        },
        onError: (err) => {
          onError(message(err, 'Could not upload the file. Please try again.'));
        },
      },
    );
  };

  const busy = upload.isPending;
  return (
    <>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        className="hidden"
        accept={acceptFor(category)}
        aria-label={`Choose a file to upload (${rulesText(category)})`}
        disabled={disabled || busy}
        onChange={onChange}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        onClick={() => {
          inputRef.current?.click();
        }}
      >
        {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Upload aria-hidden />}
        {busy ? PHASE_LABEL[upload.phase] : label}
      </Button>
      <span className="sr-only" role="status">
        {busy ? PHASE_LABEL[upload.phase] : ''}
      </span>
    </>
  );
}

function StatusNote({ doc }: { doc: DocumentDto }) {
  if (doc.status === 'PENDING_UPLOAD') {
    return <span className="text-xs text-warning-text">Upload not finished</span>;
  }
  if (doc.status === 'REJECTED') {
    return (
      <span className="text-xs text-danger-text">
        Rejected{doc.rejectionReason ? `: ${doc.rejectionReason}` : ''}
      </span>
    );
  }
  return null;
}

/**
 * Files attached to a record: list (name, size, uploader, date), upload, download and
 * delete (confirmed). Buttons follow the member's rights — cosmetic; the API checks.
 */
export function AttachmentList({
  title,
  description,
  category,
  entityId,
  canView,
  canManage,
  emptyText = 'No files attached yet.',
}: {
  title: string;
  description?: string;
  category: DocumentCategory;
  entityId: string;
  canView: boolean;
  canManage: boolean;
  emptyText?: string;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const tz = context.settings.timeZone;
  const docs = useDocuments(
    orgId,
    { entityType: CATEGORY_ENTITY[category], entityId, category },
    canView,
  );
  const download = useDownloadDocument(orgId);
  const remove = useDeleteDocument(orgId);
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DocumentDto | null>(null);

  if (!canView) return null;
  const list = docs.data ?? [];
  const full = list.length >= UPLOAD_RULES[category].maxPerEntity;

  return (
    <DetailCard
      title={title}
      description={description}
      actions={
        canManage ? (
          <UploadButton
            category={category}
            entityId={entityId}
            disabled={docs.isPending || full}
            onError={setProblem}
          />
        ) : null
      }
    >
      <div className="space-y-3">
        {problem ? (
          <p
            role="alert"
            className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text"
          >
            {problem}
          </p>
        ) : null}
        {docs.isPending ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : docs.isError ? (
          <ErrorState
            className="py-6"
            message={message(docs.error, 'Could not load the files.')}
            onRetry={() => void docs.refetch()}
          />
        ) : list.length === 0 ? (
          <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <Paperclip aria-hidden className="size-4" />
            {emptyText}
          </p>
        ) : (
          <ul className="divide-y rounded-md border text-[13px]">
            {list.map((doc) => {
              const Icon = doc.contentType === 'application/pdf' ? FileText : FileImage;
              return (
                <li key={doc.id} className="flex items-center gap-3 px-3 py-2">
                  <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium" title={doc.fileName}>
                      {doc.fileName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatFileSize(doc.sizeBytes)} · {doc.uploadedBy.name} ·{' '}
                      {formatDate(doc.createdAt, { timeZone: tz })}
                    </p>
                    <StatusNote doc={doc} />
                  </div>
                  {doc.status === 'AVAILABLE' ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Download ${doc.fileName}`}
                      title="Download"
                      disabled={download.isPending && download.variables === doc.id}
                      onClick={() => {
                        download.mutate(doc.id, {
                          onError: (e) => {
                            toast.error(message(e, 'Could not download the file.'));
                          },
                        });
                      }}
                    >
                      <Download aria-hidden />
                    </Button>
                  ) : null}
                  {canManage ? (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="text-danger-text"
                      aria-label={`Delete ${doc.fileName}`}
                      title="Delete"
                      onClick={() => {
                        setDeleting(doc);
                      }}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {canManage && full ? (
          <p className="text-xs text-muted-foreground">
            At most {UPLOAD_RULES[category].maxPerEntity} files. Delete one to add another.
          </p>
        ) : canManage ? (
          <p className="text-xs text-muted-foreground">{rulesText(category)}.</p>
        ) : null}
      </div>

      <ConfirmationDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title="Delete this file?"
        description={`“${deleting?.fileName ?? ''}” will be removed from this record. This cannot be undone.`}
        confirmLabel="Delete file"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await remove.mutateAsync(deleting.id);
            toast.success('File deleted');
          } catch (e) {
            toast.error(message(e, 'Could not delete the file.'));
            throw e;
          }
        }}
      />
    </DetailCard>
  );
}
