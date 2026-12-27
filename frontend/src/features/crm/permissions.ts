'use client';

import { OPEN_LEAD_STATUSES, type LeadDto, type PermissionKey } from '@buildora/shared';
import { useWorkspace } from '@/features/workspace/workspace-context';

/**
 * CRM permissions can be held organization-wide or only inside some projects (a sales
 * executive who sells one project). These helpers mirror the API's rules
 * (backend/src/modules/crm/lead-access.ts) so the screens only offer what will work.
 * Cosmetic only — the API checks every request.
 */
export function useCrmAccess() {
  const { permissions, context } = useWorkspace();
  const scoped = context.projectPermissions;
  return {
    memberId: context.memberId,
    /** Held for the whole organization. */
    orgWide: (key: PermissionKey) => permissions.has(key),
    /** Held organization-wide or in at least one project. */
    anywhere: (key: PermissionKey) =>
      permissions.has(key) || Object.values(scoped).some((keys) => keys.includes(key)),
    /** Held for this project (a lead without a project needs it organization-wide). */
    inProject: (projectId: string | null | undefined, key: PermissionKey) =>
      permissions.has(key) || (projectId ? (scoped[projectId] ?? []).includes(key) : false),
  };
}

export type CrmAccess = ReturnType<typeof useCrmAccess>;

/** May open the CRM screens at all (own or all leads, anywhere). */
export function useCanViewCrm(): boolean {
  const access = useCrmAccess();
  return access.anywhere('crm.lead.view_own') || access.anywhere('crm.lead.view_all');
}

export function isOpenLead(lead: Pick<LeadDto, 'status'>): boolean {
  return OPEN_LEAD_STATUSES.includes(lead.status);
}

/** What the member may do with one lead, judged by the lead's project. */
export function useLeadPermissions(lead: LeadDto | undefined) {
  const access = useCrmAccess();
  const projectId = lead?.project?.id ?? null;
  const open = lead ? isOpenLead(lead) : false;
  const converted = Boolean(lead?.customer);
  const canEdit = access.inProject(projectId, 'crm.lead.edit');
  const canManageVisits = access.inProject(projectId, 'crm.site_visit.manage');
  return {
    canEdit,
    /** WON is set by the booking workflow and cannot be changed by hand. */
    canChangeStatus: canEdit && lead?.status !== 'WON',
    canAssign: access.inProject(projectId, 'crm.lead.assign'),
    /** Converted leads cannot be deleted (the customer keeps the link). */
    canDelete: access.inProject(projectId, 'crm.lead.delete') && !converted,
    canLogActivity: canEdit,
    canScheduleFollowUp: canEdit && open,
    canManageVisits,
    canScheduleVisit: canManageVisits && open,
    canConvertNew: canEdit && !converted && access.orgWide('customer.create'),
    canConvertExisting: canEdit && !converted && access.orgWide('customer.view'),
    canViewCustomers: access.orgWide('customer.view'),
  };
}

export type LeadPermissions = ReturnType<typeof useLeadPermissions>;
