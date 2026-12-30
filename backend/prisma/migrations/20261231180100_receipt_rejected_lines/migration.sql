-- Phase 7.4 follow-up: a goods receipt line may turn the whole delivery of an item away
-- (accepted 0, rejected > 0). Every other stock line still moves a positive quantity.
-- Replaces one CHECK with a looser one; no data changes.
ALTER TABLE stock_document_lines DROP CONSTRAINT stock_document_lines_quantity_positive;
ALTER TABLE stock_document_lines
  ADD CONSTRAINT stock_document_lines_quantity_positive CHECK (
    quantity > 0 OR (quantity = 0 AND rejected_quantity > 0 AND purchase_order_line_id IS NOT NULL));
