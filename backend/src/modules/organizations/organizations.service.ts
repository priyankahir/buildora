import {
  ErrorCode,
  TRIAL_DAYS,
  type CreateOrganizationInput,
  type OrganizationDto,
  type OrganizationSettingsDto,
  type UpdateOrganizationInput,
} from '@buildora/shared';
import { isUniqueViolation } from '../../database/errors.js';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantScope } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toOrganizationDto, toSettingsDto } from './organizations.mapper.js';
import * as repo from './organizations.repository.js';

export function createOrganizationsService(prisma: PrismaClient) {
  return {
    /**
     * Onboarding: organization + settings + system roles + creator as Owner, all in
     * ONE transaction (docs/BUSINESS_WORKFLOWS.md §8). Either everything exists
     * afterwards, or nothing does.
     */
    async create(userId: string, input: CreateOrganizationInput): Promise<OrganizationDto> {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { emailVerifiedAt: true },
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
          const organization = await repo.insertOrganization(tx, organizationId, userId, input);
          const roleIds = await repo.insertSystemRoles(tx, organizationId);
          const ownerRoleId = roleIds.get('ORG_OWNER');
          if (!ownerRoleId) throw new Error('Owner role template missing');
          await repo.insertActiveMember(tx, organizationId, userId, [ownerRoleId]);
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
      scope: TenantScope,
      input: UpdateOrganizationInput,
    ): Promise<OrganizationDto> {
      return withTenant(prisma, scope, async (tx) =>
        toOrganizationDto(await repo.updateOrganization(tx, scope.organizationId, input)),
      );
    },
  };
}

export type OrganizationsService = ReturnType<typeof createOrganizationsService>;
