/**
 * Recognise database errors without leaking Prisma types into modules.
 * Codes: https://www.prisma.io/docs/orm/reference/error-reference
 */
interface PrismaLikeError {
  code: string;
  meta?: unknown;
}

function isPrismaError(err: unknown): err is PrismaLikeError {
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { code?: unknown }).code === 'string' &&
    /^P\d{4}$/.test((err as { code: string }).code)
  );
}

/**
 * What identifies the violated unique constraint: column names (`meta.target`, or the
 * driver adapter's `constraint.fields`) and/or the index name (`constraint.index`,
 * e.g. "projects_organization_id_code_key"). Only these are inspected — the rest of
 * `meta` holds generic words (`"name": "DriverAdapterError"`, messages …) that would
 * otherwise match almost any field name.
 */
function uniqueConstraintParts(meta: unknown): string[] {
  if (typeof meta !== 'object' || meta === null) return [];
  const m = meta as {
    target?: unknown;
    driverAdapterError?: { cause?: { constraint?: { fields?: unknown; index?: unknown } } };
  };
  const parts: unknown[] = [];
  if (Array.isArray(m.target)) parts.push(...(m.target as unknown[]));
  else parts.push(m.target);
  const constraint = m.driverAdapterError?.cause?.constraint;
  if (Array.isArray(constraint?.fields)) parts.push(...(constraint.fields as unknown[]));
  parts.push(constraint?.index);
  return parts.filter((p): p is string => typeof p === 'string');
}

/** Unique constraint violated. Optionally check that `field` is part of the constraint. */
export function isUniqueViolation(err: unknown, field?: string): boolean {
  if (!isPrismaError(err) || err.code !== 'P2002') return false;
  if (!field) return true;
  return uniqueConstraintParts(err.meta).some((part) => part.includes(field));
}

/** Foreign key constraint violated (includes cross-organization references). */
export function isForeignKeyViolation(err: unknown): boolean {
  return isPrismaError(err) && err.code === 'P2003';
}

/** Update/delete target not found (or hidden by Row-Level Security). */
export function isRecordNotFound(err: unknown): boolean {
  return isPrismaError(err) && err.code === 'P2025';
}
