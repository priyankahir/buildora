import type { PrismaClient } from '../../database/prisma.js';
import { createFollowUpsService } from './follow-ups.service.js';
import { createLeadSourcesService } from './lead-sources.service.js';
import { createLeadTimelineService } from './lead-timeline.service.js';
import { createLeadsService } from './leads.service.js';
import { createSiteVisitsService } from './site-visits.service.js';

/**
 * Phase 6.2 CRM: leads, timeline, follow-ups, site visits, lead sources, duplicate
 * detection and assignable members. Who may see and change which lead is decided in one
 * place, `lead-access.ts`; every service applies it to the lead row read from the
 * database (never to ids or projects taken from the request).
 */
export function createCrmService(prisma: PrismaClient) {
  return {
    sources: createLeadSourcesService(prisma),
    leads: createLeadsService(prisma),
    timeline: createLeadTimelineService(prisma),
    followUps: createFollowUpsService(prisma),
    siteVisits: createSiteVisitsService(prisma),
  };
}

export type CrmService = ReturnType<typeof createCrmService>;
