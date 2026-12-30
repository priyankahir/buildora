import {
  DEFAULT_LEAD_SOURCES,
  SYSTEM_ROLE_TEMPLATES,
  type CreateOrganizationInput,
  type SystemRoleKey,
  type UpdateOrganizationInput,
} from '@buildora/shared';
import type { TenantTx } from '../../database/tenant.js';
import { uuidv7 } from '../../shared/ids.js';
import { organizationSelect, settingsSelect } from './organizations.mapper.js';

export async function insertOrganization(
  tx: TenantTx,
  organizationId: string,
  createdByUserId: string,
  input: CreateOrganizationInput,
  isSample = false,
) {
  return tx.organization.create({
    data: {
      id: organizationId,
      isSample,
      name: input.name,
      slug: input.slug,
      legalName: input.legalName ?? null,
      gstin: input.gstin ?? null,
      pan: input.pan ?? null,
      createdByUserId,
      settings: {
        create: {
          currency: input.currency,
          timeZone: input.timeZone,
          fiscalYearStartMonth: input.fiscalYearStartMonth,
        },
      },
    },
    select: organizationSelect,
  });
}

/** Copy every system role template into the new organization. Returns key → role id. */
export async function insertSystemRoles(
  tx: TenantTx,
  organizationId: string,
): Promise<Map<SystemRoleKey, string>> {
  const ids = new Map(SYSTEM_ROLE_TEMPLATES.map((t) => [t.key, uuidv7()]));
  const roleId = (key: SystemRoleKey) => {
    const id = ids.get(key);
    if (!id) throw new Error(`Missing id for role ${key}`);
    return id;
  };

  await tx.role.createMany({
    data: SYSTEM_ROLE_TEMPLATES.map((t) => ({
      id: roleId(t.key),
      organizationId,
      name: t.name,
      description: t.description,
      isSystem: true,
      systemKey: t.key,
    })),
  });
  await tx.rolePermission.createMany({
    data: SYSTEM_ROLE_TEMPLATES.flatMap((t) =>
      t.permissions.map((permissionKey) => ({
        organizationId,
        roleId: roleId(t.key),
        permissionKey,
      })),
    ),
  });
  return ids;
}

export async function insertActiveMember(
  tx: TenantTx,
  organizationId: string,
  userId: string,
  roleIds: readonly string[],
): Promise<string> {
  const memberId = uuidv7();
  await tx.organizationMember.create({
    data: { id: memberId, organizationId, userId, status: 'ACTIVE', joinedAt: new Date() },
  });
  await tx.memberRole.createMany({
    data: roleIds.map((roleId) => ({ organizationId, memberId, roleId })),
  });
  return memberId;
}

export async function findOrganization(tx: TenantTx, organizationId: string) {
  return tx.organization.findFirst({ where: { id: organizationId }, select: organizationSelect });
}

export async function findSettings(tx: TenantTx, organizationId: string) {
  return tx.organizationSettings.findFirst({ where: { organizationId }, select: settingsSelect });
}

export async function updateOrganization(
  tx: TenantTx,
  organizationId: string,
  input: UpdateOrganizationInput,
) {
  return tx.organization.update({
    where: { id: organizationId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
      ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
      ...(input.pan !== undefined ? { pan: input.pan } : {}),
    },
    select: organizationSelect,
  });
}

/** Every new organization starts with the default CRM lead sources (editable later). */
export async function insertDefaultLeadSources(
  tx: TenantTx,
  organizationId: string,
): Promise<void> {
  await tx.leadSource.createMany({
    data: DEFAULT_LEAD_SOURCES.map((name, i) => ({
      id: uuidv7(),
      organizationId,
      name,
      sortOrder: i + 1,
    })),
  });
}
