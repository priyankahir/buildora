import type { RequestHandler } from 'express';
import { createOrganizationSchema, updateOrganizationSchema } from '@buildora/shared';
import { getAuth, getTenant } from '../../middlewares/authenticate.js';
import { validated } from '../../middlewares/validate.js';
import type { OrganizationsService } from './organizations.service.js';

export function createOrganizationsController(service: OrganizationsService) {
  const create: RequestHandler = async (req, res) => {
    const input = validated(req, 'body', createOrganizationSchema);
    const organization = await service.create(getAuth(req).userId, input);
    res.status(201).json({ data: organization });
  };

  const getCurrent: RequestHandler = async (req, res) => {
    res.json({ data: await service.getCurrent(getTenant(req)) });
  };

  const updateCurrent: RequestHandler = async (req, res) => {
    const input = validated(req, 'body', updateOrganizationSchema);
    res.json({ data: await service.updateCurrent(getTenant(req), input) });
  };

  return { create, getCurrent, updateCurrent };
}
