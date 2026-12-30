import { Router, type Request, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  approvalDecisionSchema,
  approvalListQuerySchema,
  approvalRuleInputSchema,
  approvalRuleListQuerySchema,
  approvalRuleUpdateSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import {
  allowAnyMember,
  requirePermission,
  requireScopedPermission,
} from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { ApprovalRulesService } from './approval-rules.service.js';
import type { ApprovalsService } from './approvals.service.js';

const requestParams = yup.object({ requestId: uuidString().required() });
const ruleParams = yup.object({ ruleId: uuidString().required() });

/**
 * /organization/approvals. Any member may list and open the requests they are involved
 * in (the service filters: requester, approvers, settings managers); deciding needs
 * `approval.act` (organization-wide or in the request's project) and being an approver of
 * the current step (service + database).
 */
export function approvalsRoutes(service: ApprovalsService): Router {
  const t = getTenant;
  const id = (req: Request) => validated(req, 'params', requestParams).requestId;
  const h = {
    list: (async (req, res) => {
      const { items, meta } = await service.list(
        t(req),
        validated(req, 'query', approvalListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    count: (async (req, res) => {
      res.json({ data: { waitingForMe: await service.countMine(t(req)) } });
    }) satisfies RequestHandler,
    get: (async (req, res) => {
      res.json({ data: await service.get(t(req), id(req)) });
    }) satisfies RequestHandler,
    decide: (async (req, res) => {
      res.json({
        data: await service.decide(t(req), id(req), validated(req, 'body', approvalDecisionSchema)),
      });
    }) satisfies RequestHandler,
  };
  const r = Router();
  r.get('/', allowAnyMember(), validate({ query: approvalListQuerySchema }), h.list);
  r.get('/count', allowAnyMember(), h.count);
  r.get('/:requestId', allowAnyMember(), validate({ params: requestParams }), h.get);
  r.post(
    '/:requestId/decision',
    requireScopedPermission('approval.act'),
    validate({ params: requestParams, body: approvalDecisionSchema }),
    h.decide,
  );
  return r;
}

/** /organization/approval-rules: organization settings. */
export function approvalRulesRoutes(service: ApprovalRulesService): Router {
  const t = getTenant;
  const id = (req: Request) => validated(req, 'params', ruleParams).ruleId;
  const h = {
    list: (async (req, res) => {
      res.json({
        data: await service.list(t(req), validated(req, 'query', approvalRuleListQuerySchema)),
      });
    }) satisfies RequestHandler,
    create: (async (req, res) => {
      res.status(201).json({
        data: await service.create(t(req), validated(req, 'body', approvalRuleInputSchema)),
      });
    }) satisfies RequestHandler,
    update: (async (req, res) => {
      res.json({
        data: await service.update(
          t(req),
          id(req),
          validated(req, 'body', approvalRuleUpdateSchema),
        ),
      });
    }) satisfies RequestHandler,
    archive: (async (req, res) => {
      await service.archive(t(req), id(req));
      res.status(204).end();
    }) satisfies RequestHandler,
  };
  const manage = requirePermission('org.settings.manage');
  const r = Router();
  r.get(
    '/',
    requirePermission('org.settings.view'),
    validate({ query: approvalRuleListQuerySchema }),
    h.list,
  );
  r.post('/', manage, validate({ body: approvalRuleInputSchema }), h.create);
  r.put(
    '/:ruleId',
    manage,
    validate({ params: ruleParams, body: approvalRuleUpdateSchema }),
    h.update,
  );
  r.post('/:ruleId/archive', manage, validate({ params: ruleParams }), h.archive);
  return r;
}
