/**
 * Subscription plans (decision PD-1, docs/PRODUCT_REQUIREMENTS.md §6.1).
 * These are the INITIAL values seeded into `subscription_plans`. After seeding, the
 * database is the source of truth (platform admins may edit prices and limits), so
 * the seed only inserts missing plans and never overwrites existing ones.
 * Prices are indicative placeholders in INR per month.
 */
export type PlanCode = 'TRIAL' | 'STARTER' | 'GROWTH' | 'ENTERPRISE';

export interface PlanDefinition {
  code: PlanCode;
  name: string;
  maxProjects: number | null;
  maxMembers: number | null;
  storageGb: number | null;
  priceMonthly: string | null;
}

export const SUBSCRIPTION_PLANS: readonly PlanDefinition[] = [
  {
    code: 'TRIAL',
    name: 'Trial',
    maxProjects: 2,
    maxMembers: 5,
    storageGb: 2,
    priceMonthly: '0.00',
  },
  {
    code: 'STARTER',
    name: 'Starter',
    maxProjects: 3,
    maxMembers: 10,
    storageGb: 10,
    priceMonthly: '4999.00',
  },
  {
    code: 'GROWTH',
    name: 'Growth',
    maxProjects: 15,
    maxMembers: 50,
    storageGb: 100,
    priceMonthly: '14999.00',
  },
  {
    code: 'ENTERPRISE',
    name: 'Enterprise',
    maxProjects: null,
    maxMembers: null,
    storageGb: null,
    priceMonthly: null,
  },
];

export const TRIAL_DAYS = 14;
export const TRIAL_GRACE_DAYS = 7;
