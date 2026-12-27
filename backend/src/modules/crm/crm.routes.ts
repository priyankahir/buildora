import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  duplicateQuerySchema,
  followUpCompleteSchema,
  followUpInputSchema,
  followUpListQuerySchema,
  leadActivityInputSchema,
  leadAssignSchema,
  leadConvertSchema,
  leadInputSchema,
  leadListQuerySchema,
  leadSourceInputSchema,
  leadStatusSchema,
  leadUpdateSchema,
  siteVisitInputSchema,
  siteVisitListQuerySchema,
  siteVisitUpdateSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import {
  allowAnyMember,
  requireAnyScopedPermission,
  requirePermission,
  requireScopedPermission,
} from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { CrmService } from './crm.service.js';

const sourceParams = yup.object({ sourceId: uuidString().required() });
const leadParams = yup.object({ leadId: uuidString().required() });
const activityParams = yup.object({
  leadId: uuidString().required(),
  activityId: uuidString().required(),
});
const followUpParams = yup.object({ followUpId: uuidString().required() });
const siteVisitParams = yup.object({ siteVisitId: uuidString().required() });
const projectFilter = yup.object({ projectId: uuidString().optional() });
const timelineQuery = yup.object({
  pageSize: yup.number().integer().min(1).max(100).default(50),
  /** Opaque: pass back `meta.nextCursor`. */
  cursor: yup.string().trim().max(200).optional(),
});

/** Seeing leads at all: own leads OR all leads, organization-wide or in some project. */
const canSeeLeads = () => requireAnyScopedPermission('crm.lead.view_own', 'crm.lead.view_all');

/**
 * /organization/crm. CRM permissions may be granted per project, so action routes use
 * project-scoped guards (the member holds the key somewhere) and the service then
 * applies lead-access.ts to the actual lead: invisible → 404, visible but not allowed
 * → 403. Lead sources are organization settings (`crm.settings.manage`).
 */
export function crmRoutes(service: CrmService): Router {
  const t = getTenant;
  const h = {
    // ─── Lead sources ──────────────────────────────────────────────────────────
    listSources: (async (req, res) => {
      res.json({ data: await service.sources.list(t(req)) });
    }) satisfies RequestHandler,
    createSource: (async (req, res) => {
      res.status(201).json({
        data: await service.sources.create(t(req), validated(req, 'body', leadSourceInputSchema)),
      });
    }) satisfies RequestHandler,
    updateSource: (async (req, res) => {
      const { sourceId } = validated(req, 'params', sourceParams);
      res.json({
        data: await service.sources.update(
          t(req),
          sourceId,
          validated(req, 'body', leadSourceInputSchema),
        ),
      });
    }) satisfies RequestHandler,

    // ─── Leads ─────────────────────────────────────────────────────────────────
    listLeads: (async (req, res) => {
      const { items, meta } = await service.leads.list(
        t(req),
        validated(req, 'query', leadListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    summary: (async (req, res) => {
      const { projectId } = validated(req, 'query', projectFilter);
      res.json({ data: await service.leads.summary(t(req), projectId) });
    }) satisfies RequestHandler,
    duplicates: (async (req, res) => {
      res.json({
        data: await service.leads.duplicates(t(req), validated(req, 'query', duplicateQuerySchema)),
      });
    }) satisfies RequestHandler,
    createLead: (async (req, res) => {
      res.status(201).json({
        data: await service.leads.create(t(req), validated(req, 'body', leadInputSchema)),
      });
    }) satisfies RequestHandler,
    getLead: (async (req, res) => {
      res.json({
        data: await service.leads.get(t(req), validated(req, 'params', leadParams).leadId),
      });
    }) satisfies RequestHandler,
    updateLead: (async (req, res) => {
      const { leadId } = validated(req, 'params', leadParams);
      res.json({
        data: await service.leads.update(t(req), leadId, validated(req, 'body', leadUpdateSchema)),
      });
    }) satisfies RequestHandler,
    setStatus: (async (req, res) => {
      const { leadId } = validated(req, 'params', leadParams);
      res.json({
        data: await service.leads.setStatus(
          t(req),
          leadId,
          validated(req, 'body', leadStatusSchema),
        ),
      });
    }) satisfies RequestHandler,
    assign: (async (req, res) => {
      const { leadId } = validated(req, 'params', leadParams);
      res.json({
        data: await service.leads.assign(t(req), leadId, validated(req, 'body', leadAssignSchema)),
      });
    }) satisfies RequestHandler,
    deleteLead: (async (req, res) => {
      await service.leads.remove(t(req), validated(req, 'params', leadParams).leadId);
      res.status(204).end();
    }) satisfies RequestHandler,
    convert: (async (req, res) => {
      const { leadId } = validated(req, 'params', leadParams);
      res.json({
        data: await service.leads.convert(
          t(req),
          leadId,
          validated(req, 'body', leadConvertSchema),
        ),
      });
    }) satisfies RequestHandler,
    assignableMembers: (async (req, res) => {
      const { projectId } = validated(req, 'query', projectFilter);
      res.json({ data: await service.leads.assignableMembers(t(req), projectId) });
    }) satisfies RequestHandler,

    // ─── Timeline ──────────────────────────────────────────────────────────────
    listActivities: (async (req, res) => {
      const { leadId } = validated(req, 'params', leadParams);
      const { items, meta } = await service.timeline.list(
        t(req),
        leadId,
        validated(req, 'query', timelineQuery),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    createActivity: (async (req, res) => {
      const { leadId } = validated(req, 'params', leadParams);
      res.status(201).json({
        data: await service.timeline.create(
          t(req),
          leadId,
          validated(req, 'body', leadActivityInputSchema),
        ),
      });
    }) satisfies RequestHandler,
    deleteActivity: (async (req, res) => {
      const { leadId, activityId } = validated(req, 'params', activityParams);
      await service.timeline.remove(t(req), leadId, activityId);
      res.status(204).end();
    }) satisfies RequestHandler,

    // ─── Follow-ups ────────────────────────────────────────────────────────────
    leadFollowUps: (async (req, res) => {
      res.json({
        data: await service.followUps.listForLead(
          t(req),
          validated(req, 'params', leadParams).leadId,
        ),
      });
    }) satisfies RequestHandler,
    createFollowUp: (async (req, res) => {
      const { leadId } = validated(req, 'params', leadParams);
      res.status(201).json({
        data: await service.followUps.create(
          t(req),
          leadId,
          validated(req, 'body', followUpInputSchema),
        ),
      });
    }) satisfies RequestHandler,
    completeFollowUp: (async (req, res) => {
      const { followUpId } = validated(req, 'params', followUpParams);
      res.json({
        data: await service.followUps.complete(
          t(req),
          followUpId,
          validated(req, 'body', followUpCompleteSchema),
        ),
      });
    }) satisfies RequestHandler,
    listFollowUps: (async (req, res) => {
      const { items, meta } = await service.followUps.list(
        t(req),
        validated(req, 'query', followUpListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,

    // ─── Site visits ───────────────────────────────────────────────────────────
    leadSiteVisits: (async (req, res) => {
      res.json({
        data: await service.siteVisits.listForLead(
          t(req),
          validated(req, 'params', leadParams).leadId,
        ),
      });
    }) satisfies RequestHandler,
    scheduleSiteVisit: (async (req, res) => {
      const { leadId } = validated(req, 'params', leadParams);
      res.status(201).json({
        data: await service.siteVisits.schedule(
          t(req),
          leadId,
          validated(req, 'body', siteVisitInputSchema),
        ),
      });
    }) satisfies RequestHandler,
    updateSiteVisit: (async (req, res) => {
      const { siteVisitId } = validated(req, 'params', siteVisitParams);
      res.json({
        data: await service.siteVisits.update(
          t(req),
          siteVisitId,
          validated(req, 'body', siteVisitUpdateSchema),
        ),
      });
    }) satisfies RequestHandler,
    listSiteVisits: (async (req, res) => {
      const { items, meta } = await service.siteVisits.list(
        t(req),
        validated(req, 'query', siteVisitListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
  };

  // One flat router: the route registry cannot see into nested routers.
  const r = Router();

  r.get('/lead-sources', allowAnyMember(), h.listSources);
  r.post(
    '/lead-sources',
    requirePermission('crm.settings.manage'),
    validate({ body: leadSourceInputSchema }),
    h.createSource,
  );
  r.put(
    '/lead-sources/:sourceId',
    requirePermission('crm.settings.manage'),
    validate({ params: sourceParams, body: leadSourceInputSchema }),
    h.updateSource,
  );

  r.get('/leads', canSeeLeads(), validate({ query: leadListQuerySchema }), h.listLeads);
  // Before /leads/:leadId, which would otherwise capture "summary".
  r.get('/leads/summary', canSeeLeads(), validate({ query: projectFilter }), h.summary);
  r.get(
    '/duplicates',
    requireAnyScopedPermission('crm.lead.view_own', 'crm.lead.view_all', 'crm.lead.create'),
    validate({ query: duplicateQuerySchema }),
    h.duplicates,
  );
  r.post(
    '/leads',
    requireScopedPermission('crm.lead.create'),
    validate({ body: leadInputSchema }),
    h.createLead,
  );
  r.get('/leads/:leadId', canSeeLeads(), validate({ params: leadParams }), h.getLead);
  r.put(
    '/leads/:leadId',
    requireScopedPermission('crm.lead.edit'),
    validate({ params: leadParams, body: leadUpdateSchema }),
    h.updateLead,
  );
  r.post(
    '/leads/:leadId/status',
    requireScopedPermission('crm.lead.edit'),
    validate({ params: leadParams, body: leadStatusSchema }),
    h.setStatus,
  );
  r.post(
    '/leads/:leadId/assign',
    requireScopedPermission('crm.lead.assign'),
    validate({ params: leadParams, body: leadAssignSchema }),
    h.assign,
  );
  r.delete(
    '/leads/:leadId',
    requireScopedPermission('crm.lead.delete'),
    validate({ params: leadParams }),
    h.deleteLead,
  );
  // customer.create / customer.view (depending on the mode) is checked by the service.
  r.post(
    '/leads/:leadId/convert',
    requireScopedPermission('crm.lead.edit'),
    validate({ params: leadParams, body: leadConvertSchema }),
    h.convert,
  );

  r.get(
    '/leads/:leadId/activities',
    canSeeLeads(),
    validate({ params: leadParams, query: timelineQuery }),
    h.listActivities,
  );
  r.post(
    '/leads/:leadId/activities',
    requireScopedPermission('crm.lead.edit'),
    validate({ params: leadParams, body: leadActivityInputSchema }),
    h.createActivity,
  );
  r.delete(
    '/leads/:leadId/activities/:activityId',
    requireScopedPermission('crm.lead.edit'),
    validate({ params: activityParams }),
    h.deleteActivity,
  );

  r.get(
    '/leads/:leadId/follow-ups',
    canSeeLeads(),
    validate({ params: leadParams }),
    h.leadFollowUps,
  );
  r.post(
    '/leads/:leadId/follow-ups',
    requireScopedPermission('crm.lead.edit'),
    validate({ params: leadParams, body: followUpInputSchema }),
    h.createFollowUp,
  );
  r.post(
    '/follow-ups/:followUpId/complete',
    requireScopedPermission('crm.lead.edit'),
    validate({ params: followUpParams, body: followUpCompleteSchema }),
    h.completeFollowUp,
  );
  r.get(
    '/follow-ups',
    canSeeLeads(),
    validate({ query: followUpListQuerySchema }),
    h.listFollowUps,
  );

  r.get(
    '/leads/:leadId/site-visits',
    canSeeLeads(),
    validate({ params: leadParams }),
    h.leadSiteVisits,
  );
  r.post(
    '/leads/:leadId/site-visits',
    requireScopedPermission('crm.site_visit.manage'),
    validate({ params: leadParams, body: siteVisitInputSchema }),
    h.scheduleSiteVisit,
  );
  r.put(
    '/site-visits/:siteVisitId',
    requireScopedPermission('crm.site_visit.manage'),
    validate({ params: siteVisitParams, body: siteVisitUpdateSchema }),
    h.updateSiteVisit,
  );
  r.get(
    '/site-visits',
    canSeeLeads(),
    validate({ query: siteVisitListQuerySchema }),
    h.listSiteVisits,
  );

  r.get(
    '/assignable-members',
    requireScopedPermission('crm.lead.assign'),
    validate({ query: projectFilter }),
    h.assignableMembers,
  );
  return r;
}
