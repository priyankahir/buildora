/*
 * CRM page tabs. Kept out of the client components so the (server) page can read
 * `?tab=` without importing client code.
 */
export type CrmTab = 'leads' | 'follow-ups' | 'site-visits';

export const CRM_TABS: readonly CrmTab[] = ['leads', 'follow-ups', 'site-visits'];

/** A `?tab=` value from the address, or the Leads tab. */
export function parseCrmTab(value: string | string[] | undefined): CrmTab {
  return CRM_TABS.find((t) => t === value) ?? 'leads';
}
