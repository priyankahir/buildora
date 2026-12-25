import * as yup from 'yup';

/**
 * Any RFC 9562 UUID (versions 1–8). Use this instead of Yup's built-in `.uuid()`,
 * which only accepts versions 1–5 and would reject Buildora's UUIDv7 ids.
 */
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const uuidString = () =>
  yup
    .string()
    .trim()
    .matches(UUID_PATTERN, { message: 'Must be a valid id', excludeEmptyString: true });
