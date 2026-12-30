-- Phase 7.3 follow-up: the document label and rule name copied into an approval request
-- are part of what it is about, so they are frozen like the other subject fields.
-- Replaces the trigger function only; no table or data changes.
CREATE OR REPLACE FUNCTION buildora_approval_request_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'PENDING' THEN
    RAISE EXCEPTION 'approval request % is % and cannot change', OLD.id, OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.entity_type IS DISTINCT FROM OLD.entity_type
     OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
     OR NEW.entity_label IS DISTINCT FROM OLD.entity_label
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.rule_id IS DISTINCT FROM OLD.rule_id
     OR NEW.rule_name IS DISTINCT FROM OLD.rule_name
     OR NEW.requested_by_member_id IS DISTINCT FROM OLD.requested_by_member_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'what an approval request is about cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
