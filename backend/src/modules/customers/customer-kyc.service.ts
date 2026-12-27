import {
  ErrorCode,
  maskPan,
  type CustomerKycDto,
  type CustomerKycRevealDto,
  type KycDecisionInput,
  type KycInput,
} from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { SecretBox } from '../../shared/secret-box.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { versionConflict } from '../projects/projects.service.js';
import {
  assertHolds,
  assertNotArchived,
  customerLabel,
  loadCustomer,
  loadCustomerForChange,
} from './customer-loaders.js';
import { toKycDto } from './customers.mapper.js';
import { findKyc, findKycSecrets } from './customers.repository.js';

/**
 * Customer KYC (docs/SECURITY.md §3 "Field-level sensitivity", §5).
 *
 * - The full PAN is stored only encrypted (`kycBox`, AES-256-GCM) next to a masked copy,
 *   and leaves the API only through `revealKyc` (customer.kyc.view, audited).
 * - Of the Aadhaar number only the last 4 digits are kept; the full number is dropped as
 *   soon as the request is read — it is never stored, logged, audited or returned.
 * - Audit records say WHAT changed (flags, status), never the numbers, not even masked.
 */

/** Identity numbers typed into free text (e.g. a rejection reason) would bypass all of the above. */
const PAN_IN_TEXT = /[A-Z]{5}\d{4}[A-Z]/i;
const AADHAAR_IN_TEXT = /\d{4}[\s-]?\d{4}[\s-]?\d{4}/;

function assertNoIdentityNumbers(field: string, text: string): void {
  if (PAN_IN_TEXT.test(text) || AADHAAR_IN_TEXT.test(text)) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
      details: [{ field, message: 'Do not write PAN or Aadhaar numbers here' }],
    });
  }
}

const noNumbersYet = () =>
  new AppError(ErrorCode.VALIDATION_FAILED, 'Enter a PAN or an Aadhaar number.', {
    details: [{ field: 'pan', message: 'Enter a PAN or an Aadhaar number' }],
  });

export function createCustomerKycService(deps: { prisma: PrismaClient; kycBox: SecretBox }) {
  const { prisma, kycBox } = deps;

  async function reload(tx: TenantTx, ctx: TenantContext, customerId: string) {
    const row = await findKyc(tx, ctx.organizationId, customerId);
    if (!row) throw new Error('KYC record missing after it was written.');
    return toKycDto(row);
  }

  /** Columns for a new PAN: encrypted original + masked copy (null clears both). */
  function panColumns(pan: string | null) {
    return pan
      ? { panMasked: maskPan(pan), panEncrypted: kycBox.encrypt(pan) }
      : { panMasked: null, panEncrypted: null };
  }

  /** Whether `pan` is the PAN already stored. An undecryptable value counts as different. */
  function isStoredPan(
    stored: { panMasked: string | null; panEncrypted: string | null },
    pan: string,
  ): boolean {
    if (!stored.panEncrypted || stored.panMasked !== maskPan(pan)) return false;
    try {
      return kycBox.decrypt(stored.panEncrypted) === pan;
    } catch {
      return false;
    }
  }

  return {
    /** Masked KYC, or null when nothing has been recorded yet. */
    async getKyc(ctx: TenantContext, customerId: string): Promise<CustomerKycDto | null> {
      return withTenant(prisma, ctx, async (tx) => {
        const customer = await loadCustomer(tx, ctx, customerId);
        const row = await findKyc(tx, ctx.organizationId, customer.id);
        return row ? toKycDto(row) : null;
      });
    },

    /**
     * Record or change PAN / Aadhaar. A field left out keeps its value, null clears it.
     * Creates the KYC record when missing (no `version`); otherwise `version` must match.
     * Any changed number sends the KYC back to PENDING (it has to be verified again).
     */
    async saveKyc(
      ctx: TenantContext,
      customerId: string,
      input: KycInput,
    ): Promise<CustomerKycDto> {
      // From here on only the last 4 Aadhaar digits exist (undefined = keep, null = clear).
      const aadhaarLast4 =
        input.aadhaar === undefined || input.aadhaar === null
          ? input.aadhaar
          : input.aadhaar.slice(-4);
      const pan = input.pan;

      return withTenant(prisma, ctx, async (tx) => {
        const customer = await loadCustomerForChange(tx, ctx, customerId);
        assertNotArchived(customer);
        const stored = await findKycSecrets(tx, ctx.organizationId, customer.id);
        const audit = {
          action: 'customer.kyc_updated',
          entityType: 'customer',
          entityId: customer.id,
          entityLabel: customerLabel(customer),
        } as const;

        if (!stored) {
          // Someone who read a KYC version is looking at a record that does not exist here.
          if (input.version !== undefined) throw versionConflict();
          if (!pan && !aadhaarLast4) throw noNumbersYet();
          await tx.customerKyc.create({
            data: {
              id: uuidv7(),
              organizationId: ctx.organizationId,
              customerId: customer.id,
              ...panColumns(pan ?? null),
              aadhaarLast4: aadhaarLast4 ?? null,
            },
            select: { id: true },
          });
          await writeAudit(tx, ctx, {
            ...audit,
            after: {
              panChanged: Boolean(pan),
              aadhaarChanged: Boolean(aadhaarLast4),
              status: 'PENDING',
            },
          });
          return reload(tx, ctx, customer.id);
        }

        // Missing or stale version: the record changed since the caller read it.
        if (input.version !== stored.version) throw versionConflict();
        const panChanged =
          pan !== undefined &&
          (pan === null ? stored.panEncrypted !== null : !isStoredPan(stored, pan));
        // Only the last 4 Aadhaar digits are stored, so a re-entered number cannot be
        // compared with the previous one: any submitted number counts as a change.
        const aadhaarChanged =
          aadhaarLast4 !== undefined && (aadhaarLast4 !== null || stored.aadhaarLast4 !== null);
        if (!panChanged && !aadhaarChanged) return reload(tx, ctx, customer.id);

        const updated = await tx.customerKyc.updateMany({
          where: { id: stored.id, organizationId: ctx.organizationId, version: stored.version },
          data: {
            ...(panChanged ? panColumns(pan ?? null) : {}),
            ...(aadhaarChanged ? { aadhaarLast4: aadhaarLast4 ?? null } : {}),
            // Changed numbers have to be verified again.
            status: 'PENDING',
            verifiedByMemberId: null,
            verifiedAt: null,
            rejectionReason: null,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        await writeAudit(tx, ctx, {
          ...audit,
          before: { status: stored.status },
          after: { panChanged, aadhaarChanged, status: 'PENDING' },
        });
        return reload(tx, ctx, customer.id);
      });
    },

    /**
     * Verify or reject the recorded numbers (customer.edit + customer.kyc.view: the
     * verifier must be able to see the full PAN to compare it with the document).
     * Both outcomes record who decided and when (`verifiedBy`/`verifiedAt`, shown as
     * "rejected by X on Y" for a rejection); only a rejection keeps a reason.
     */
    async decideKyc(
      ctx: TenantContext,
      customerId: string,
      input: KycDecisionInput,
    ): Promise<CustomerKycDto> {
      assertHolds(ctx, 'customer.edit');
      assertHolds(ctx, 'customer.kyc.view');
      const reason = input.decision === 'REJECTED' ? (input.reason ?? '') : null;
      if (reason !== null) {
        if (!reason) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
            details: [{ field: 'reason', message: 'Give a reason for rejecting' }],
          });
        }
        assertNoIdentityNumbers('reason', reason);
      }

      return withTenant(prisma, ctx, async (tx) => {
        const customer = await loadCustomerForChange(tx, ctx, customerId);
        assertNotArchived(customer);
        const stored = await findKycSecrets(tx, ctx.organizationId, customer.id);
        if (!stored || (stored.panMasked === null && stored.aadhaarLast4 === null)) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'Record the PAN or Aadhaar number before verifying KYC.',
          );
        }
        const updated = await tx.customerKyc.updateMany({
          where: { id: stored.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: input.decision,
            rejectionReason: reason,
            // The decider (verified OR rejected). The CHECKs require these for VERIFIED and
            // a reason for REJECTED; a number change clears all three (back to PENDING).
            verifiedByMemberId: ctx.memberId,
            verifiedAt: new Date(),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        await writeAudit(tx, ctx, {
          action: 'customer.kyc_verified',
          entityType: 'customer',
          entityId: customer.id,
          entityLabel: customerLabel(customer),
          before: { status: stored.status },
          after: { decision: input.decision, reason },
        });
        return reload(tx, ctx, customer.id);
      });
    },

    /**
     * The full PAN, for holders of organization-wide customer.kyc.view AND customer.view
     * (KYC is part of the customer profile: no profile access, no PAN). Every reveal is
     * audited in the same transaction: if the audit record cannot be written, nothing is
     * revealed. Archived customers stay readable, so their PAN can be revealed too.
     */
    async revealKyc(ctx: TenantContext, customerId: string): Promise<CustomerKycRevealDto> {
      assertHolds(ctx, 'customer.view');
      assertHolds(ctx, 'customer.kyc.view');
      return withTenant(prisma, ctx, async (tx) => {
        const customer = await loadCustomer(tx, ctx, customerId);
        const stored = await findKycSecrets(tx, ctx.organizationId, customer.id);
        if (!stored?.panEncrypted) return { pan: null }; // nothing to reveal, nothing to audit
        const pan = kycBox.decrypt(stored.panEncrypted);
        await writeAudit(tx, ctx, {
          action: 'customer.kyc_revealed',
          entityType: 'customer',
          entityId: customer.id,
          entityLabel: customerLabel(customer),
          after: { fields: ['pan'] },
        });
        return { pan };
      });
    },
  };
}

export type CustomerKycService = ReturnType<typeof createCustomerKycService>;
