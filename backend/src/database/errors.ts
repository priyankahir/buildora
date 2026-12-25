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

/** Unique constraint violated. Optionally check that `field` is among the columns. */
export function isUniqueViolation(err: unknown, field?: string): boolean {
  if (!isPrismaError(err) || err.code !== 'P2002') return false;
  if (!field) return true;
  return JSON.stringify(err.meta ?? {}).includes(field);
}

/** Foreign key constraint violated (includes cross-organization references). */
export function isForeignKeyViolation(err: unknown): boolean {
  return isPrismaError(err) && err.code === 'P2003';
}

/** Update/delete target not found (or hidden by Row-Level Security). */
export function isRecordNotFound(err: unknown): boolean {
  return isPrismaError(err) && err.code === 'P2025';
}
