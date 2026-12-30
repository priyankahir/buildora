'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  type DocumentCategory,
  type DocumentDto,
  type DocumentEntityType,
  type DownloadUrlDto,
  type OrganizationProfileDto,
  type OrganizationProfileInput,
  type UploadTicketDto,
} from '@buildora/shared';
import { ApiError, apiBlob, apiData, apiRequest, apiSendBlob } from '@/lib/api-client';
import { openDownloadUrl, saveBlob } from './files';

const DOCS = '/organization/documents';

/** Every key starts with ['org', orgId] so switching organizations drops them all. */
export const documentKeys = {
  all: (orgId: string) => ['org', orgId, 'documents'] as const,
  list: (orgId: string, filter: DocumentFilter) => ['org', orgId, 'documents', filter] as const,
  preview: (orgId: string, documentId: string) =>
    ['org', orgId, 'documents', 'preview', documentId] as const,
  profile: (orgId: string) => ['org', orgId, 'profile'] as const,
};

export interface DocumentFilter {
  entityType: DocumentEntityType;
  entityId: string;
  category?: DocumentCategory | undefined;
}

/** Files change the documents lists, the letterhead (logo) and the audit log. */
function useInvalidateDocuments(orgId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [documentKeys.all(orgId), documentKeys.profile(orgId), ['org', orgId, 'audit-logs']].map(
        (queryKey) => queryClient.invalidateQueries({ queryKey }),
      ),
    );
}

export function useDocuments(orgId: string, filter: DocumentFilter, enabled = true) {
  return useQuery({
    queryKey: documentKeys.list(orgId, filter),
    queryFn: ({ signal }) =>
      apiData<DocumentDto[]>(DOCS, {
        organizationId: orgId,
        signal,
        query: {
          entityType: filter.entityType,
          entityId: filter.entityId,
          category: filter.category,
        },
      }),
    enabled,
  });
}

/** Sends the bytes the way the ticket says. */
async function sendBytes(ticket: UploadTicketDto, file: File, orgId: string): Promise<void> {
  if (ticket.method === 'api-put') {
    // Local driver: through the API client (cookies, CSRF, organization header, retry).
    await apiSendBlob(ticket.url, file, {
      method: 'PUT',
      contentType: file.type,
      organizationId: orgId,
    });
    return;
  }
  // S3 presigned POST: straight to the bucket, no cookies and no API headers.
  if (!ticket.url.startsWith('https://')) {
    throw new ApiError(0, 'INVALID_URL', 'The upload address is not valid.');
  }
  const form = new FormData();
  for (const [key, value] of Object.entries(ticket.fields)) form.append(key, value);
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch(ticket.url, { method: 'POST', body: form, credentials: 'omit' });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Could not upload the file. Check your connection and try again.',
    );
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      'UPLOAD_FAILED',
      'The file storage did not accept the file. Please try again.',
    );
  }
}

export type UploadPhase = 'idle' | 'sending' | 'checking';

/**
 * Upload: ask for a ticket → send the bytes → ask the server to check them (size, file
 * signature, scan). `phase` says which step is running. A rejected file throws an ApiError
 * carrying the server's reason.
 */
export function useUploadDocument(orgId: string) {
  const invalidate = useInvalidateDocuments(orgId);
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const mutation = useMutation({
    mutationFn: async (vars: {
      category: DocumentCategory;
      entityId: string | null;
      file: File;
    }) => {
      setPhase('sending');
      const ticket = await apiData<UploadTicketDto>(`${DOCS}/upload-url`, {
        method: 'POST',
        organizationId: orgId,
        body: {
          category: vars.category,
          entityId: vars.entityId,
          fileName: vars.file.name,
          contentType: vars.file.type,
          sizeBytes: vars.file.size,
        },
      });
      try {
        await sendBytes(ticket, vars.file, orgId);
      } catch (error) {
        // Free the slot the pending file holds (best effort; the server also expires it).
        void apiRequest(`${DOCS}/${ticket.documentId}`, {
          method: 'DELETE',
          organizationId: orgId,
        }).catch(() => undefined);
        throw error;
      }
      setPhase('checking');
      const doc = await apiData<DocumentDto>(`${DOCS}/${ticket.documentId}/complete`, {
        method: 'POST',
        body: {},
        organizationId: orgId,
      });
      if (doc.status === 'REJECTED') {
        throw new ApiError(422, 'FILE_REJECTED', doc.rejectionReason ?? 'The file was rejected.');
      }
      return doc;
    },
    onSettled: async () => {
      setPhase('idle');
      await invalidate();
    },
  });
  return { ...mutation, phase };
}

export function useDeleteDocument(orgId: string) {
  const invalidate = useInvalidateDocuments(orgId);
  return useMutation({
    mutationFn: (documentId: string) =>
      apiRequest<void>(`${DOCS}/${documentId}`, { method: 'DELETE', organizationId: orgId }),
    onSuccess: invalidate,
  });
}

/** Asks for a short-lived signed link, then lets the browser download it. */
export function useDownloadDocument(orgId: string) {
  return useMutation({
    mutationFn: async (documentId: string) => {
      const link = await apiData<DownloadUrlDto>(`${DOCS}/${documentId}/download-url`, {
        organizationId: orgId,
      });
      openDownloadUrl(link.url);
    },
  });
}

/** A signed link for an image preview (refreshed before it expires). */
export function useDocumentLink(orgId: string, documentId: string | null) {
  return useQuery({
    queryKey: documentKeys.preview(orgId, documentId ?? ''),
    queryFn: ({ signal }) =>
      apiData<DownloadUrlDto>(`${DOCS}/${documentId}/download-url`, {
        organizationId: orgId,
        signal,
      }),
    enabled: Boolean(documentId),
    staleTime: 60_000,
    refetchInterval: 4 * 60_000,
  });
}

/** Downloads a generated PDF through the API client and saves it under the server's name. */
export async function downloadPdf(orgId: string, path: string, fallbackName: string) {
  const { blob, filename } = await apiBlob(path, {
    organizationId: orgId,
    accept: 'application/pdf',
  });
  saveBlob(blob, filename ?? fallbackName);
}

// ─── Organization letterhead ─────────────────────────────────────────────────────

export function useOrganizationProfile(orgId: string, enabled = true) {
  return useQuery({
    queryKey: documentKeys.profile(orgId),
    queryFn: ({ signal }) =>
      apiData<OrganizationProfileDto>('/organization/profile', { organizationId: orgId, signal }),
    enabled,
  });
}

export function useSaveOrganizationProfile(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: OrganizationProfileInput) =>
      apiData<OrganizationProfileDto>('/organization/profile', {
        method: 'PUT',
        body: input,
        organizationId: orgId,
      }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(documentKeys.profile(orgId), saved);
      await queryClient.invalidateQueries({ queryKey: ['org', orgId, 'audit-logs'] });
    },
  });
}
