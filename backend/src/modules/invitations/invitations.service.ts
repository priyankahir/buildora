import {
  ErrorCode,
  type CreateInvitationInput,
  type InvitationDto,
  type InvitationPreviewDto,
} from '@buildora/shared';
import type { AppConfig } from '../../config/env.js';
import type { PrismaClient } from '../../database/prisma.js';
import { bindInvitationTenant, withInvitationToken, withTenant } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { randomToken, sha256Hex } from '../auth/tokens.js';
import type { EmailService } from '../email/email.service.js';
import { invitationMessage } from '../email/templates.js';
import { assertCanGrantRoles, assertMemberCapacity } from '../authz/grant-guards.js';
import type { TenantContext } from '../../types/context.js';
import type { RequestMeta } from '../../shared/request-meta.js';
import { writeAudit } from '../audit/audit.writer.js';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const invalidLink = () =>
  new AppError(
    ErrorCode.INVALID_OR_EXPIRED_LINK,
    'This invitation is invalid, used or has expired.',
  );

export function createInvitationsService(deps: {
  prisma: PrismaClient;
  config: AppConfig;
  email: EmailService;
}) {
  const { prisma, config, email } = deps;

  return {
    async create(actor: TenantContext, input: CreateInvitationInput): Promise<InvitationDto> {
      const token = randomToken();
      const result = await withTenant(prisma, actor, async (tx) => {
        const roles = await assertCanGrantRoles(tx, actor, input.roleIds);

        const existingMember = await tx.organizationMember.findFirst({
          where: {
            organizationId: actor.organizationId,
            status: 'ACTIVE',
            user: { email: input.email },
          },
          select: { id: true },
        });
        if (existingMember) {
          throw new AppError(ErrorCode.CONFLICT, 'This person is already a member.', {
            details: [{ field: 'email', message: 'Already a member of this organization' }],
          });
        }

        // One pending invitation per email: a new invite replaces the previous one.
        await tx.organizationInvitation.updateMany({
          where: {
            organizationId: actor.organizationId,
            email: input.email,
            acceptedAt: null,
            revokedAt: null,
          },
          data: { revokedAt: new Date() },
        });
        await assertMemberCapacity(tx, actor.organizationId, { includePendingInvitations: true });

        const invitation = await tx.organizationInvitation.create({
          data: {
            id: uuidv7(),
            organizationId: actor.organizationId,
            email: input.email,
            tokenHash: sha256Hex(token),
            roleIds: roles.map((r) => r.id),
            invitedByMemberId: actor.memberId,
            expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
          },
          select: { id: true, email: true, expiresAt: true, createdAt: true },
        });
        // One transaction = one connection: queries run one after another (never Promise.all).
        const organization = await tx.organization.findFirstOrThrow({
          where: { id: actor.organizationId },
          select: { name: true },
        });
        const inviter = await tx.organizationMember.findFirstOrThrow({
          where: { id: actor.memberId },
          select: { user: { select: { fullName: true } } },
        });
        await writeAudit(tx, actor, {
          action: 'invitation.created',
          entityType: 'invitation',
          entityId: invitation.id,
          entityLabel: invitation.email,
          after: { email: invitation.email, roles: roles.map((r) => r.name).sort() },
        });
        return { invitation, roles, organization, inviterName: inviter.user.fullName };
      });

      await email.send(
        invitationMessage(
          result.invitation.email,
          result.organization.name,
          result.inviterName,
          `${config.appOrigin}/invite/${token}`,
        ),
      );
      return {
        id: result.invitation.id,
        email: result.invitation.email,
        roles: result.roles.map((r) => r.name).sort(),
        invitedBy: result.inviterName,
        expiresAt: result.invitation.expiresAt.toISOString(),
        createdAt: result.invitation.createdAt.toISOString(),
      };
    },

    async listPending(actor: TenantContext): Promise<InvitationDto[]> {
      return withTenant(prisma, actor, async (tx) => {
        const rows = await tx.organizationInvitation.findMany({
          where: {
            organizationId: actor.organizationId,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          select: {
            id: true,
            email: true,
            roleIds: true,
            expiresAt: true,
            createdAt: true,
            invitedBy: { select: { user: { select: { fullName: true } } } },
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
        });
        const roleNames = new Map(
          (
            await tx.role.findMany({
              where: {
                organizationId: actor.organizationId,
                id: { in: rows.flatMap((r) => r.roleIds) },
              },
              select: { id: true, name: true },
            })
          ).map((r) => [r.id, r.name]),
        );
        return rows.map((r) => ({
          id: r.id,
          email: r.email,
          roles: r.roleIds.flatMap((id) => roleNames.get(id) ?? []).sort(),
          invitedBy: r.invitedBy.user.fullName,
          expiresAt: r.expiresAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
        }));
      });
    },

    async revoke(actor: TenantContext, invitationId: string): Promise<void> {
      await withTenant(prisma, actor, async (tx) => {
        const invitation = await tx.organizationInvitation.findFirst({
          where: {
            id: invitationId,
            organizationId: actor.organizationId,
            acceptedAt: null,
            revokedAt: null,
          },
          select: { id: true, email: true },
        });
        if (!invitation) throw new NotFoundError('Invitation not found.');
        const result = await tx.organizationInvitation.updateMany({
          where: { id: invitation.id, acceptedAt: null, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        if (result.count === 0) throw new NotFoundError('Invitation not found.');
        await writeAudit(tx, actor, {
          action: 'invitation.revoked',
          entityType: 'invitation',
          entityId: invitation.id,
          entityLabel: invitation.email,
        });
      });
    },

    /** Public preview of an invitation link (before signing in). */
    async preview(token: string): Promise<InvitationPreviewDto> {
      return withInvitationToken(prisma, sha256Hex(token), async (itx) => {
        const invitation = await itx.organizationInvitation.findFirst({
          where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          select: { organizationId: true, email: true, expiresAt: true, invitedByMemberId: true },
        });
        if (!invitation) throw invalidLink();
        const tx = await bindInvitationTenant(itx, { organizationId: invitation.organizationId });
        const organization = await tx.organization.findFirstOrThrow({
          where: { id: invitation.organizationId },
          select: { name: true, status: true },
        });
        const inviter = await tx.organizationMember.findFirstOrThrow({
          where: { id: invitation.invitedByMemberId },
          select: { user: { select: { fullName: true } } },
        });
        if (organization.status !== 'ACTIVE') throw invalidLink();
        return {
          organizationName: organization.name,
          invitedBy: inviter.user.fullName,
          email: invitation.email,
          expiresAt: invitation.expiresAt.toISOString(),
        };
      });
    },

    /**
     * Accept as the signed-in user. The invitation must be addressed to the user's
     * VERIFIED email; the organization comes from the invitation row, not from input.
     */
    async accept(
      userId: string,
      token: string,
      meta: RequestMeta,
    ): Promise<{ organizationId: string; slug: string }> {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, emailVerifiedAt: true, fullName: true },
      });
      if (!user) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in again.');
      if (!user.emailVerifiedAt) {
        throw new AppError(
          ErrorCode.EMAIL_NOT_VERIFIED,
          'Verify your email address before joining an organization.',
        );
      }

      return withInvitationToken(prisma, sha256Hex(token), async (itx) => {
        const invitation = await itx.organizationInvitation.findFirst({
          where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true, organizationId: true, email: true, roleIds: true },
        });
        if (!invitation) throw invalidLink();
        if (invitation.email.toLowerCase() !== user.email.toLowerCase()) {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'This invitation was sent to a different email address.',
          );
        }

        const tx = await bindInvitationTenant(itx, {
          organizationId: invitation.organizationId,
          userId,
        });
        const organization = await tx.organization.findFirstOrThrow({
          where: { id: invitation.organizationId },
          select: { slug: true, status: true },
        });
        if (organization.status !== 'ACTIVE') throw invalidLink();

        const existing = await tx.organizationMember.findFirst({
          where: { organizationId: invitation.organizationId, userId },
          select: { id: true, status: true },
        });
        if (existing?.status === 'ACTIVE') {
          throw new AppError(ErrorCode.CONFLICT, 'You are already a member of this organization.');
        }
        if (existing?.status === 'SUSPENDED') {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Your membership is suspended. Contact an administrator.',
          );
        }
        await assertMemberCapacity(tx, invitation.organizationId, {
          includePendingInvitations: false,
        });

        // Only roles that still exist in this organization are granted.
        const roles = await tx.role.findMany({
          where: { organizationId: invitation.organizationId, id: { in: invitation.roleIds } },
          select: { id: true },
        });
        const memberId = existing?.id ?? uuidv7();
        if (existing) {
          await tx.organizationMember.update({
            where: { id: existing.id },
            data: { status: 'ACTIVE', joinedAt: new Date(), removedAt: null },
          });
        } else {
          await tx.organizationMember.create({
            data: {
              id: memberId,
              organizationId: invitation.organizationId,
              userId,
              status: 'ACTIVE',
              joinedAt: new Date(),
            },
          });
        }
        await tx.memberRole.createMany({
          data: roles.map((r) => ({
            organizationId: invitation.organizationId,
            memberId,
            roleId: r.id,
          })),
          skipDuplicates: true,
        });
        await tx.organizationInvitation.update({
          where: { id: invitation.id },
          data: { acceptedAt: new Date(), acceptedByUserId: userId },
        });
        await tx.user.update({
          where: { id: userId },
          data: { lastOrganizationId: invitation.organizationId },
        });
        // The new member is the actor of their own joining.
        await writeAudit(
          tx,
          {
            organizationId: invitation.organizationId,
            memberId,
            memberName: user.fullName,
            requestId: meta.requestId ?? undefined,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          {
            action: 'member.joined',
            entityType: 'member',
            entityId: memberId,
            entityLabel: user.fullName,
            after: { email: user.email, invitationId: invitation.id },
          },
        );
        return { organizationId: invitation.organizationId, slug: organization.slug };
      });
    },
  };
}

export type InvitationsService = ReturnType<typeof createInvitationsService>;
