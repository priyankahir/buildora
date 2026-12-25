import type { RequestHandler } from 'express';
import {
  createOrganizationSchema,
  updateOrganizationSchema,
  updateSecuritySettingsSchema,
} from '@buildora/shared';
import { getAuth, getTenant } from '../../middlewares/authenticate.js';
import { validated } from '../../middlewares/validate.js';
import { requestMeta } from '../../shared/request-meta.js';
import type { OrganizationsService } from './organizations.service.js';

export function createOrganizationsController(service: OrganizationsService) {
  const create: RequestHandler = async (req, res) => {
    const input = validated(req, 'body', createOrganizationSchema);
    const organization = await service.create(getAuth(req).userId, input, requestMeta(req));
    res.status(201).json({ data: organization });
  };

  const getCurrent: RequestHandler = async (req, res) => {
    res.json({ data: await service.getCurrent(getTenant(req)) });
  };

  const updateCurrent: RequestHandler = async (req, res) => {
    const input = validated(req, 'body', updateOrganizationSchema);
    res.json({ data: await service.updateCurrent(getTenant(req), input) });
  };

  const updateSecurity: RequestHandler = async (req, res) => {
    const input = validated(req, 'body', updateSecuritySettingsSchema);
    res.json({
      data: await service.updateSecurity(getTenant(req), input, getAuth(req).mfaEnabled),
    });
  };

  return { create, getCurrent, updateCurrent, updateSecurity };
}
