import { ErrorCode, STOCK_UNIT_SHORT, type StockTransactionType } from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';

/**
 * The stock posting engine (Phase 7.2). Every movement of stock goes through
 * `planMoves` + `writeMoves` inside the caller's transaction:
 *
 * 1. `planMoves` locks the balance row of every (warehouse, item) the movement touches,
 *    always in the same order (warehouse id, then item id), so two postings that touch
 *    the same rows wait for each other instead of deadlocking. Queries run one after
 *    another (one connection per transaction).
 * 2. With the rows locked it values each move at weighted average cost:
 *    - out: average cost of the warehouse; taking the whole quantity takes the whole
 *      value (no rounding crumbs are left behind);
 *    - in: the rate given (adjustments, receipts), the exact value of the paired out move
 *      (transfers), or the project's net issued value (returns).
 *    Stock never goes negative: a move that takes more than the warehouse holds fails
 *    with INSUFFICIENT_STOCK and nothing is written.
 * 3. `writeMoves` appends the ledger rows and stores the new balances.
 */

type Dec = Prisma.Decimal;
const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const toMoney = (v: Dec) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const toRate = (v: Dec) => v.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

export interface MoveInput {
  /** The document line this move belongs to. */
  lineId: string;
  /** Index of the line in the request (for field errors). */
  lineIndex: number;
  warehouseId: string;
  itemId: string;
  type: StockTransactionType;
  direction: 'IN' | 'OUT';
  /** Positive. */
  quantity: Dec;
  /** Project the stock goes to or comes back from (issues and returns). */
  projectId: string | null;
  /** IN only: rate per unit. */
  unitCost?: Dec;
  /** IN only: take the value of an earlier move in the same list (transfer-in). */
  valueOfMove?: number;
}

export interface PlannedMove extends MoveInput {
  /** Rate recorded on the ledger row. */
  unitCost: Dec;
  /** Value moved (positive). */
  value: Dec;
  /** Warehouse quantity after this move. */
  balanceAfter: Dec;
}

export interface StockNames {
  items: Map<string, { name: string; unit: string }>;
  warehouses: Map<string, { code: string }>;
}

interface Balance {
  quantity: Dec;
  value: Dec;
}

const pairKey = (warehouseId: string, itemId: string) => `${warehouseId}:${itemId}`;

function insufficient(field: string, message: string): AppError {
  return new AppError(ErrorCode.INSUFFICIENT_STOCK, message, { details: [{ field, message }] });
}

/** "120 bags", "18.5 MT" (no trailing zeros). */
const amount = (q: Dec, unit: string) =>
  `${q.toString()} ${(STOCK_UNIT_SHORT as Record<string, string | undefined>)[unit] ?? unit}`.trim();

/** Lock (creating when missing) the balance rows, in a fixed order. */
async function lockBalances(
  tx: TenantTx,
  organizationId: string,
  moves: MoveInput[],
): Promise<Map<string, Balance>> {
  const pairs = [...new Set(moves.map((m) => pairKey(m.warehouseId, m.itemId)))].sort();
  const balances = new Map<string, Balance>();
  for (const key of pairs) {
    const [warehouseId, itemId] = key.split(':') as [string, string];
    await tx.$executeRaw`
      INSERT INTO stock_balances (organization_id, warehouse_id, item_id, quantity, value, updated_at)
      VALUES (${organizationId}::uuid, ${warehouseId}::uuid, ${itemId}::uuid, 0, 0, now())
      ON CONFLICT DO NOTHING`;
    const rows = await tx.$queryRaw<{ quantity: unknown; value: unknown }[]>`
      SELECT quantity::text AS quantity, value::text AS value
        FROM stock_balances
       WHERE organization_id = ${organizationId}::uuid
         AND warehouse_id = ${warehouseId}::uuid
         AND item_id = ${itemId}::uuid
         FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new Error('Stock balance row missing after insert.');
    balances.set(key, { quantity: D(String(row.quantity)), value: D(String(row.value)) });
  }
  return balances;
}

/** Quantity and value issued to a project from a warehouse, net of returns. */
async function netIssued(
  tx: TenantTx,
  organizationId: string,
  m: MoveInput,
): Promise<{ quantity: Dec; value: Dec }> {
  const sum = await tx.stockTransaction.aggregate({
    where: {
      organizationId,
      warehouseId: m.warehouseId,
      itemId: m.itemId,
      projectId: m.projectId,
      type: { in: ['ISSUE', 'RETURN'] },
    },
    _sum: { quantity: true, value: true },
  });
  // Issues are negative, returns positive: the net issued amount is the negated sum.
  return {
    quantity: (sum._sum.quantity ?? D(0)).neg(),
    value: (sum._sum.value ?? D(0)).neg(),
  };
}

/**
 * Lock and value a list of moves. Throws INSUFFICIENT_STOCK (nothing written) when a
 * warehouse, or a project's issued stock for a return, would go below zero.
 */
export async function planMoves(
  tx: TenantTx,
  organizationId: string,
  moves: MoveInput[],
  names: StockNames,
): Promise<PlannedMove[]> {
  const balances = await lockBalances(tx, organizationId, moves);
  const planned: PlannedMove[] = [];
  for (const m of moves) {
    const key = pairKey(m.warehouseId, m.itemId);
    const bal = balances.get(key);
    if (!bal) throw new Error('Balance not locked.');
    const item = names.items.get(m.itemId) ?? { name: 'this item', unit: '' };
    const code = names.warehouses.get(m.warehouseId)?.code ?? 'the warehouse';
    const field = `lines[${m.lineIndex}].quantity`;
    let unitCost: Dec;
    let value: Dec;

    if (m.direction === 'OUT') {
      if (m.quantity.gt(bal.quantity)) {
        throw insufficient(
          field,
          `Only ${amount(bal.quantity, item.unit)} of ${item.name} is in ${code}.`,
        );
      }
      unitCost = toRate(bal.value.div(bal.quantity));
      value = m.quantity.eq(bal.quantity)
        ? bal.value
        : toMoney(bal.value.mul(m.quantity).div(bal.quantity));
      bal.quantity = bal.quantity.sub(m.quantity);
      bal.value = bal.value.sub(value);
    } else {
      if (m.type === 'RETURN') {
        // Valued at what the project was charged for it, so its net consumption stays right.
        const net = await netIssued(tx, organizationId, m);
        if (m.quantity.gt(net.quantity)) {
          throw insufficient(
            field,
            `Only ${amount(net.quantity, item.unit)} of ${item.name} was issued to this project from ${code}.`,
          );
        }
        value = m.quantity.eq(net.quantity)
          ? net.value
          : toMoney(net.value.mul(m.quantity).div(net.quantity));
      } else if (m.valueOfMove !== undefined) {
        const source = planned[m.valueOfMove];
        if (!source) throw new Error('Paired move not planned yet.');
        value = source.value;
      } else {
        if (!m.unitCost) throw new Error('A move into stock needs a rate.');
        value = toMoney(m.unitCost.mul(m.quantity));
      }
      unitCost = m.unitCost ?? toRate(value.div(m.quantity));
      bal.quantity = bal.quantity.add(m.quantity);
      bal.value = bal.value.add(value);
    }
    planned.push({ ...m, unitCost, value, balanceAfter: bal.quantity });
  }
  return planned;
}

/** Append the ledger rows of planned moves and store the new balances. */
export async function writeMoves(
  tx: TenantTx,
  ctx: TenantContext,
  documentId: string,
  planned: PlannedMove[],
): Promise<void> {
  const final = new Map<
    string,
    { warehouseId: string; itemId: string; quantity: Dec; value: Dec }
  >();
  const data: Prisma.StockTransactionCreateManyInput[] = [];
  for (const p of planned) {
    const sign = p.direction === 'IN' ? 1 : -1;
    data.push({
      id: uuidv7(),
      organizationId: ctx.organizationId,
      warehouseId: p.warehouseId,
      itemId: p.itemId,
      documentId,
      lineId: p.lineId,
      type: p.type,
      quantity: p.quantity.mul(sign),
      unitCost: p.unitCost,
      value: p.value.mul(sign),
      balanceAfter: p.balanceAfter,
      projectId: p.projectId,
      createdByMemberId: ctx.memberId,
    });
    const key = pairKey(p.warehouseId, p.itemId);
    const prev = final.get(key);
    const delta = { quantity: p.quantity.mul(sign), value: p.value.mul(sign) };
    final.set(key, {
      warehouseId: p.warehouseId,
      itemId: p.itemId,
      quantity: (prev?.quantity ?? D(0)).add(delta.quantity),
      value: (prev?.value ?? D(0)).add(delta.value),
    });
  }
  await tx.stockTransaction.createMany({ data });
  for (const b of final.values()) {
    await tx.stockBalance.update({
      where: {
        organizationId_warehouseId_itemId: {
          organizationId: ctx.organizationId,
          warehouseId: b.warehouseId,
          itemId: b.itemId,
        },
      },
      data: { quantity: { increment: b.quantity }, value: { increment: b.value } },
    });
  }
}

/** Value of a document: what went out (or in); adjustments net in minus out. */
export function documentValue(planned: PlannedMove[], kind: 'out' | 'in' | 'net'): Dec {
  return planned.reduce((sum, p) => {
    if (kind === 'net') return p.direction === 'IN' ? sum.add(p.value) : sum.sub(p.value);
    return (kind === 'in') === (p.direction === 'IN') ? sum.add(p.value) : sum;
  }, D(0));
}
