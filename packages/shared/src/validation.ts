import * as yup from 'yup';

/**
 * Any RFC 9562 UUID (versions 1–8). Use this instead of Yup's built-in `.uuid()`,
 * which only accepts versions 1–5 and would reject Buildora's UUIDv7 ids.
 */
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * An empty string ("?projectId=", `{ memberId: "" }`) means "not given" (undefined), so
 * it can never reach the database as an id: `.optional()` ignores it, `.required()` /
 * `.defined()` reject it, and `null` stays the only way to clear a nullable id.
 */
export const uuidString = () =>
  yup
    .string()
    .trim()
    .transform((v: string | undefined) => (v === '' ? undefined : v))
    .matches(UUID_PATTERN, { message: 'Must be a valid id' });

/**
 * Decimal amounts travel as strings ("1250000.00") so JavaScript never rounds them
 * (docs/API_DOCUMENTATION.md §1). Numbers typed into forms are accepted and
 * normalised to strings.
 */
function decimalString(integerDigits: number, scale: number, label: string) {
  const pattern = new RegExp(String.raw`^\d{1,${integerDigits}}(\.\d{1,${scale}})?$`);
  return yup
    .string()
    .transform((value: unknown, original: unknown) =>
      typeof original === 'number'
        ? String(original)
        : typeof value === 'string'
          ? value.trim().replace(/,/g, '')
          : value,
    )
    .matches(pattern, {
      message: `Enter ${label} with up to ${scale} decimals`,
      excludeEmptyString: true,
    });
}

/** Money: up to 9,999,999,999,999,999.99 (NUMERIC(18,2)). */
export const moneyString = () => decimalString(16, 2, 'an amount');
/** Stock quantities: NUMERIC(18,3). */
export const quantityString = () => decimalString(15, 3, 'a quantity');
/** Unit costs: NUMERIC(18,4) (rates per kg or bag often need paise fractions). */
export const unitCostString = () => decimalString(14, 4, 'a rate');
/** Areas: NUMERIC(12,3). */
export const areaString = () => decimalString(9, 3, 'an area');
/** Percentages such as GST rates: NUMERIC(5,2), 0–100. */
export const percentString = () =>
  decimalString(3, 2, 'a percentage').test(
    'max-100',
    'Must be 100 or less',
    (v) => v === undefined || v === null || v === '' || Number(v) <= 100,
  );
