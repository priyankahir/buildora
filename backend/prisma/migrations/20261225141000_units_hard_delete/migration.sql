-- AlterTable
ALTER TABLE "property_units" DROP COLUMN "archived_at";


-- Never-booked units can be deleted (their number becomes free again). Booked units
-- cannot: bookings (Phase 6.3) reference units with ON DELETE RESTRICT.
GRANT DELETE ON property_units TO buildora_app;
