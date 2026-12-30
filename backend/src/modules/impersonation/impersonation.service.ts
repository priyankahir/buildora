import { ErrorCode, IMPERSONATION_MAX_MINUTES, type ImpersonationDto } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { AuthenticatedUser, TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import type { AuthzService } from '../authz/authz.service.js';
import type { EmailService } from '../email/email.service.js';
import { impersonationStartedMessage } from '../email/templates.js';
import {
  actorOf,
  endSession,
  findOpenSession,
  IMPERSONATE_PERMISSION,
  toImpersonationDto,
} from './impersonation-context.js';

export interface ImpersonationDeps {
  prisma: PrismaClient;
  authz: AuthzService;
  email: EmailService;
}

/**
 * Owner "View as member" (docs/SECURITY.md §2): an owner with two-factor authentication sees the
 * workspace exactly as one active member does, read-only, for at most 30 minutes. Starting and
 * stopping are audited and the member is told by email.
 */
export function createImpersonationService({ prisma, authz, email }: ImpersonationDeps) {
  return {
    async start(
      ctx: TenantContext,
      auth: AuthenticatedUser,
      targetMemberId: string,
    ): Promise<ImpersonationDto> {
      if (!auth.mfaEnabled) {
        throw new AppError(
          ErrorCode.MFA_REQUIRED,
          'Turn on two-factor authentication before viewing the app as a member.',
        );
      }
      const { organizationId } = ctx;
      const result = await withTenant(prisma, ctx, async (tx) => {
        const target = await tx.organizationMember.findFirst({
          where: { id: targetMemberId, organizationId },
          select: {
            id: true,
            status: true,
            userId: true,
            user: { select: { fullName: true, email: true } },
            organization: { select: { name: true } },
          },
        });
        if (!target) throw new NotFoundError('Member not found.');
        if (target.id === ctx.memberId) {
          throw new AppError(ErrorCode.INVALID_STATE, 'You cannot view the app as yourself.');
        }
        if (target.status !== 'ACTIVE') {
          throw new AppError(ErrorCode.INVALID_STATE, 'Only active members can be viewed as.');
        }
        const check = await authz.checkMembership(tx, organizationId, target.userId);
        if (check.outcome !== 'ok') {
          throw new AppError(ErrorCode.INVALID_STATE, 'Only active members can be viewed as.');
        }
        if (check.grants.permissions.has(IMPERSONATE_PERMISSION)) {
          throw new AppError(ErrorCode.FORBIDDEN, 'You cannot view the app as another owner.');
        }

        // One open session per owner: a new one replaces the old one.
        const open = await findOpenSession(tx, organizationId, ctx.memberId);
        if (open) await endSession(tx, organizationId, open, 'REPLACED', actorOf(ctx));

        const startedAt = new Date();
        const expiresAt = new Date(startedAt.getTime() + IMPERSONATION_MAX_MINUTES * 60_000);
        const row = await tx.impersonationSession.create({
          data: {
            organizationId,
            actorMemberId: ctx.memberId,
            targetMemberId: target.id,
            userSessionId: auth.sessionId,
            startedAt,
            expiresAt,
          },
          select: { id: true },
        });
        await writeAudit(tx, actorOf(ctx), {
          action: 'member.impersonation_started',
          entityType: 'member',
          entityId: target.id,
          entityLabel: target.user.fullName,
          after: { expiresAt: expiresAt.toISOString(), readOnly: true },
        });
        return {
          dto: toImpersonationDto({
            id: row.id,
            actorMemberId: ctx.memberId,
            actorName: ctx.memberName,
            targetMemberId: target.id,
            targetName: target.user.fullName,
            startedAt,
            expiresAt,
          }),
          notice: impersonationStartedMessage({
            to: target.user.email,
            memberName: target.user.fullName,
            ownerName: ctx.memberName,
            organizationName: target.organization.name,
            startedAt,
            minutes: IMPERSONATION_MAX_MINUTES,
          }),
        };
      });
      // After commit; email.send logs (never throws) delivery failures.
      await email.send(result.notice);
      return result.dto;
    },

    /** Ends the session applied to this request; a no-op when none is active. */
    async stop(ctx: TenantContext): Promise<void> {
      const info = ctx.impersonation;
      if (!info) return;
      await withTenant(prisma, ctx, async (tx) => {
        const open = await findOpenSession(tx, ctx.organizationId, info.actorMemberId);
        if (open?.id !== info.id) return;
        await endSession(tx, ctx.organizationId, open, 'STOPPED', actorOf(ctx));
      });
    },
  };
}

export type ImpersonationService = ReturnType<typeof createImpersonationService>;
