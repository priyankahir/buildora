-- Gives every existing Owner role the 'org.member.impersonate' permission (View as member).
-- Data only, additive: one catalogue row and one role_permissions row per organization.
-- Rollback: a forward migration deleting those rows (as the owner role).

-- 6. Existing organizations: give their Owner role the new permission (new organizations get
--    it from the role template). The catalogue row is inserted here so the foreign key holds
--    before the reference seed runs. Role rows are behind FORCEd RLS and this must reach every
--    organization, so FORCE is lifted for this ONE atomic statement (a DO block: any error
--    rolls the whole block back, FORCE included) and restored before it ends. The insert
--    trigger bumps the owners' authz_version, so cached permissions refresh at once.
INSERT INTO permissions (key, module, description, is_sensitive)
VALUES ('org.member.impersonate', 'organization',
        'View the app as another member (read-only, 30 minutes, audited)', true)
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE member_roles NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE organization_members NO FORCE ROW LEVEL SECURITY;

  INSERT INTO role_permissions (organization_id, role_id, permission_key)
  SELECT organization_id, id, 'org.member.impersonate'
  FROM roles
  WHERE system_key = 'ORG_OWNER'
  ON CONFLICT DO NOTHING;

  ALTER TABLE roles FORCE ROW LEVEL SECURITY;
  ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
  ALTER TABLE member_roles FORCE ROW LEVEL SECURITY;
  ALTER TABLE organization_members FORCE ROW LEVEL SECURITY;
END $$;
