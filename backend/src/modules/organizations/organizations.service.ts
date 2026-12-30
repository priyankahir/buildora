import {
  ErrorCode,
  TRIAL_DAYS,
  type CreateOrganizationInput,
  type OrganizationDto,
  type OrganizationSettingsDto,
  type UpdateOrganizationInput,
  type UpdateSecuritySettingsInput,
} from '@buildora/shared';
import { isUniqueViolation } from '../../database/errors.js';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantScope } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { RequestMeta } from '../../shared/request-meta.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit } from '../audit/audit.writer.js';
import { settingsSelect, toOrganizationDto, toSettingsDto } from './organizations.mapper.js';
import * as repo from './organizations.repository.js';

export function createOrganizationsService(prisma: PrismaClient) {
  return {
    /**
     * Onboarding: organization + settings + system roles + creator as Owner, all in
     * ONE transaction (docs/BUSINESS_WORKFLOWS.md §8). Either everything exists
     * afterwards, or nothing does.
     */
    async create(
      userId: string,
      input: CreateOrganizationInput,
      meta?: RequestMeta,
      options: { isSample?: boolean } = {},
    ): Promise<OrganizationDto> {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { emailVerifiedAt: true, fullName: true },
      });
      if (!user?.emailVerifiedAt) {
        throw new AppError(
          ErrorCode.EMAIL_NOT_VERIFIED,
          'Verify your email address before creating an organization.',
        );
      }
      const trialPlan = await prisma.subscriptionPlan.findUnique({
        where: { code: 'TRIAL' },
        select: { id: true },
      });
      if (!trialPlan) throw new Error('Subscription plans are not seeded (run `yarn db:seed`).');

      // The id is generated first so the RLS context can be set to the new org.
      const organizationId = uuidv7();
      try {
        return await withTenant(prisma, { organizationId, userId }, async (tx) => {
          const organization = await repo.insertOrganization(
            tx,
            organizationId,
            userId,
            input,
            options.isSample,
          );
          const roleIds = await repo.insertSystemRoles(tx, organizationId);
          await repo.insertDefaultLeadSources(tx, organizationId);
          const ownerRoleId = roleIds.get('ORG_OWNER');
          if (!ownerRoleId) throw new Error('Owner role template missing');
          const memberId = await repo.insertActiveMember(tx, organizationId, userId, [ownerRoleId]);
          await tx.organizationSubscription.create({
            data: {
              organizationId,
              planId: trialPlan.id,
              status: 'TRIALING',
              trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000),
            },
            select: { organizationId: true },
          });
          await tx.user.update({
            where: { id: userId },
            data: { lastOrganizationId: organizationId },
          });
          await writeAudit(
            tx,
            {
              organizationId,
              memberId,
              memberName: user.fullName,
              requestId: meta?.requestId ?? undefined,
              ip: meta?.ip ?? null,
              userAgent: meta?.userAgent ?? null,
            },
            {
              action: 'organization.created',
              entityType: 'organization',
              entityId: organizationId,
              entityLabel: organization.name,
              after: {
                name: organization.name,
                slug: organization.slug,
                isSample: organization.isSample,
              },
            },
          );
          return toOrganizationDto(organization);
        });
      } catch (err) {
        if (isUniqueViolation(err, 'slug')) {
          throw new AppError(ErrorCode.CONFLICT, 'This organization address is already taken.', {
            details: [{ field: 'slug', message: 'Already taken. Try another.' }],
          });
        }
        throw err;
      }
    },

    async getCurrent(
      scope: TenantScope,
    ): Promise<{ organization: OrganizationDto; settings: OrganizationSettingsDto }> {
      return withTenant(prisma, scope, async (tx) => {
        const [organization, settings] = await Promise.all([
          repo.findOrganization(tx, scope.organizationId),
          repo.findSettings(tx, scope.organizationId),
        ]);
        if (!organization || !settings) throw new NotFoundError('Organization not found.');
        return { organization: toOrganizationDto(organization), settings: toSettingsDto(settings) };
      });
    },

    async updateCurrent(
      actor: TenantContext,
      input: UpdateOrganizationInput,
    ): Promise<OrganizationDto> {
      return withTenant(prisma, actor, async (tx) => {
        const before = await repo.findOrganization(tx, actor.organizationId);
        if (!before) throw new NotFoundError('Organization not found.');
        const after = await repo.updateOrganization(tx, actor.organizationId, input);
        const fields = (o: typeof after) => ({
          name: o.name,
          legalName: o.legalName,
          gstin: o.gstin,
          pan: o.pan,
        });
        const changes = diffFields(fields(before), fields(after));
        if (changes) {
          await writeAudit(tx, actor, {
            action: 'organization.updated',
            entityType: 'organization',
            entityId: actor.organizationId,
            entityLabel: after.name,
            ...changes,
          });
        }
        return toOrganizationDto(after);
      });
    },

    /**
     * Organization security settings. Turning on "require two-factor" is refused
     * unless the person doing it uses two-factor themselves (no self lock-out).
     */
    async updateSecurity(
      actor: TenantContext,
      input: UpdateSecuritySettingsInput,
      actorHasMfa: boolean,
    ): Promise<OrganizationSettingsDto> {
      if (input.requireMfa && !actorHasMfa) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
          details: [
            {
              field: 'requireMfa',
              message: 'Turn on two-factor authentication for your own account first',
            },
          ],
        });
      }
      return withTenant(prisma, actor, async (tx) => {
        const before = await repo.findSettings(tx, actor.organizationId);
        if (!before) throw new NotFoundError('Organization not found.');
        const after = await tx.organizationSettings.update({
          where: { organizationId: actor.organizationId },
          data: { requireMfa: input.requireMfa },
          select: settingsSelect,
        });
        if (before.requireMfa !== after.requireMfa) {
          await writeAudit(tx, actor, {
            action: 'organization.security_updated',
            entityType: 'organization',
            entityId: actor.organizationId,
            before: { requireMfa: before.requireMfa },
            after: { requireMfa: after.requireMfa },
          });
        }
        return toSettingsDto(after);
      });
    },
  };
}

export type OrganizationsService = ReturnType<typeof createOrganizationsService>;
