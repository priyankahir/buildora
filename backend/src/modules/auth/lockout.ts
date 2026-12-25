/**
 * Account lockout (docs/SECURITY.md §2): wrong passwords AND wrong two-factor codes
 * count towards the same limit, so a stolen password cannot be used to guess codes.
 */
export const LOCKOUT_THRESHOLD = 10;
export const LOCKOUT_MINUTES = 15;
