-- CreateEnum
CREATE TYPE "DocumentEntityType" AS ENUM ('PAYMENT', 'ORGANIZATION');

-- CreateEnum
CREATE TYPE "DocumentCategory" AS ENUM ('PAYMENT_PROOF', 'ORGANIZATION_LOGO');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('PENDING_UPLOAD', 'AVAILABLE', 'REJECTED');

-- CreateEnum
CREATE TYPE "ReceiptCopyType" AS ENUM ('ORIGINAL', 'DUPLICATE');

-- CreateEnum
CREATE TYPE "ReceiptPrintChannel" AS ENUM ('DOWNLOAD', 'EMAIL');

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" "DocumentEntityType" NOT NULL,
    "category" "DocumentCategory" NOT NULL,
    "payment_id" UUID,
    "file_name" VARCHAR(200) NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'PENDING_UPLOAD',
    "rejection_reason" VARCHAR(300),
    "sha256" CHAR(64),
    "uploaded_by_member_id" UUID NOT NULL,
    "upload_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),
    "deleted_by_member_id" UUID,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_profiles" (
    "organization_id" UUID NOT NULL,
    "address_line" VARCHAR(300),
    "city" VARCHAR(100),
    "state" VARCHAR(100),
    "pincode" VARCHAR(6),
    "phone" VARCHAR(20),
    "email" VARCHAR(254),
    "website" VARCHAR(200),
    "rera_number" VARCHAR(100),
    "bank_account_name" VARCHAR(200),
    "bank_name" VARCHAR(200),
    "bank_account_number" VARCHAR(20),
    "bank_ifsc" VARCHAR(11),
    "bank_branch" VARCHAR(200),
    "letter_footer" VARCHAR(2000),
    "logo_document_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_profiles_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "receipt_prints" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "copy_type" "ReceiptCopyType" NOT NULL,
    "channel" "ReceiptPrintChannel" NOT NULL,
    "printed_by_member_id" UUID NOT NULL,
    "printed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipt_prints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documents_storage_key_key" ON "documents"("storage_key");

-- CreateIndex
CREATE INDEX "documents_organization_id_payment_id_category_idx" ON "documents"("organization_id", "payment_id", "category");

-- CreateIndex
CREATE INDEX "documents_organization_id_entity_type_category_idx" ON "documents"("organization_id", "entity_type", "category");

-- CreateIndex
CREATE INDEX "documents_organization_id_uploaded_by_member_id_idx" ON "documents"("organization_id", "uploaded_by_member_id");

-- CreateIndex
CREATE INDEX "documents_organization_id_deleted_by_member_id_idx" ON "documents"("organization_id", "deleted_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_organization_id_id_key" ON "documents"("organization_id", "id");

-- CreateIndex
CREATE INDEX "organization_profiles_organization_id_logo_document_id_idx" ON "organization_profiles"("organization_id", "logo_document_id");

-- CreateIndex
CREATE INDEX "receipt_prints_organization_id_receipt_id_idx" ON "receipt_prints"("organization_id", "receipt_id");

-- CreateIndex
CREATE INDEX "receipt_prints_organization_id_printed_by_member_id_idx" ON "receipt_prints"("organization_id", "printed_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipt_prints_organization_id_id_key" ON "receipt_prints"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_organization_id_payment_id_fkey" FOREIGN KEY ("organization_id", "payment_id") REFERENCES "payments"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_organization_id_uploaded_by_member_id_fkey" FOREIGN KEY ("organization_id", "uploaded_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_organization_id_deleted_by_member_id_fkey" FOREIGN KEY ("organization_id", "deleted_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "organization_profiles" ADD CONSTRAINT "organization_profiles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_profiles" ADD CONSTRAINT "organization_profiles_organization_id_logo_document_id_fkey" FOREIGN KEY ("organization_id", "logo_document_id") REFERENCES "documents"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "receipt_prints" ADD CONSTRAINT "receipt_prints_organization_id_receipt_id_fkey" FOREIGN KEY ("organization_id", "receipt_id") REFERENCES "receipts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "receipt_prints" ADD CONSTRAINT "receipt_prints_organization_id_printed_by_member_id_fkey" FOREIGN KEY ("organization_id", "printed_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant isolation on every new table.
SELECT buildora_apply_tenant_rls('documents');
SELECT buildora_apply_tenant_rls('organization_profiles');
SELECT buildora_apply_tenant_rls('receipt_prints');

-- 2. Data rules.
ALTER TABLE documents
  -- A payment proof points at its payment; the organization logo at nothing else.
  ADD CONSTRAINT documents_entity_consistent CHECK ((entity_type = 'PAYMENT') = (payment_id IS NOT NULL)),
  ADD CONSTRAINT documents_category_entity CHECK (
    (category = 'PAYMENT_PROOF' AND entity_type = 'PAYMENT') OR
    (category = 'ORGANIZATION_LOGO' AND entity_type = 'ORGANIZATION')),
  ADD CONSTRAINT documents_size_positive CHECK (size_bytes > 0),
  ADD CONSTRAINT documents_file_name_not_blank CHECK (btrim(file_name) <> ''),
  -- The object key is generated by the server inside the organization's own prefix.
  ADD CONSTRAINT documents_storage_key_in_org CHECK (
    storage_key LIKE 'org/' || organization_id::text || '/%'),
  ADD CONSTRAINT documents_sha256_hex CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT documents_available_consistent CHECK (
    status <> 'AVAILABLE' OR (completed_at IS NOT NULL AND sha256 IS NOT NULL)),
  ADD CONSTRAINT documents_rejected_consistent CHECK (
    (status = 'REJECTED') = (rejection_reason IS NOT NULL)),
  ADD CONSTRAINT documents_deleted_consistent CHECK (
    (deleted_at IS NULL) = (deleted_by_member_id IS NULL));
ALTER TABLE organization_profiles
  ADD CONSTRAINT organization_profiles_version_valid CHECK (version >= 0);

-- 3. At most one current logo per organization (replacing one soft-deletes the old
--    file first). Partial index: invisible to Prisma, never drop it in a generated diff.
CREATE UNIQUE INDEX documents_one_current_logo ON documents (organization_id)
  WHERE category = 'ORGANIZATION_LOGO' AND status = 'AVAILABLE' AND deleted_at IS NULL;

-- 4. Exactly one ORIGINAL copy per receipt; every later print is a DUPLICATE.
--    Partial index: invisible to Prisma, never drop it in a generated diff.
CREATE UNIQUE INDEX receipt_prints_one_original ON receipt_prints (organization_id, receipt_id)
  WHERE copy_type = 'ORIGINAL';

-- 5. Privileges for the application role. Files are soft-deleted (deleted_at), so no
--    DELETE; receipt prints are a log and are written once.
GRANT SELECT, INSERT, UPDATE ON documents, organization_profiles TO buildora_app;
GRANT SELECT, INSERT ON receipt_prints TO buildora_app;
REVOKE DELETE ON documents, organization_profiles, receipt_prints FROM buildora_app;
REVOKE UPDATE ON receipt_prints FROM buildora_app;
REVOKE TRUNCATE ON documents, organization_profiles, receipt_prints FROM buildora_app;
