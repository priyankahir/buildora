# Deployment Guide

Status: **Planned (Phase 0).** Nothing is deployed. This describes the target so earlier phases
make compatible choices. It will be rewritten with real commands in Phases 1 (local) and 10 (AWS).

## 1. Environments

| Env | Purpose | Data |
| --- | --- | --- |
| local | Developer machine, Docker Compose | Demo seeds |
| ci | Ephemeral Testcontainers | Test fixtures |
| staging | Production-like AWS stack | Synthetic data only, never real customer data |
| production | Live | Real tenants |

## 2. Local (Phase 1, implemented)

Two equivalent options; both run the same SQL (`docker/postgres/init/01-roles-and-databases.sql`):

- **Native PostgreSQL 16 on Windows** (current dev machine):
  `powershell -ExecutionPolicy Bypass -File scripts\setup-local-db.ps1`
- **Docker**: `docker compose -f docker/docker-compose.yml up -d` (Postgres, Redis, Mailpit,
  MinIO). ClamAV is added in the phase that implements file uploads.

Both create the roles `buildora_owner` (migrations, CREATEDB for Prisma's shadow DB),
`buildora_app` (runtime; NOSUPERUSER, NOBYPASSRLS, DML only via default privileges) and
`buildora_system`, plus the databases `buildora_dev` and `buildora_test`. Apps run on the host
with `yarn dev`. In development, Next.js rewrites `/api/*` to the API (same-origin, decision D-1).

The API **refuses to start** if its database role is a superuser or has BYPASSRLS.

## 3. AWS target (Phase 10, region ap-south-1 — decision D-12)

```mermaid
flowchart LR
  U[Users] --> CF[CloudFront + AWS WAF]
  CF --> ALB[Application Load Balancer<br/>/api/* → API, /* → Web]
  ALB --> WEB[ECS Fargate: Next.js]
  ALB --> API[ECS Fargate: Express API]
  WK[ECS Fargate: BullMQ workers]
  API --> RDS[(RDS PostgreSQL 16<br/>Multi-AZ, PITR)]
  WK --> RDS
  API --> EC[(ElastiCache Redis)]
  WK --> EC
  API --> S3[(S3 private + GuardDuty Malware Protection)]
  WK --> SES[Amazon SES]
  API --> SM[Secrets Manager / KMS]
```

- Containers built once per commit, promoted staging → production (same image).
- Migrations run as a one-off ECS task with the `buildora_owner` credentials **before** the new
  app version receives traffic (expand/contract policy keeps old and new versions compatible).
- RDS Proxy or PgBouncer (transaction mode) in front of Postgres when connection counts require it.
  This is compatible with `SET LOCAL` tenant context.
- Private subnets for app, DB and cache; only the ALB is public. Security groups are least-privilege.
- Observability: CloudWatch logs (JSON), metrics, alarms; OpenTelemetry traces; `pg_stat_statements`.
- Backups: RDS automated backups + PITR (retention set by policy); S3 versioning; monthly restore drill.

## 4. CI/CD (outline)

PR: lint → typecheck → tests → build. Main: build images → push to ECR → deploy staging → smoke + E2E →
manual approval → migrate production → deploy production → smoke checks → automatic rollback on
failed health checks.

## 5. Production configuration rules

- No `.env` files in images; secrets from Secrets Manager at runtime.
- `NODE_ENV=production`; API docs UI disabled; demo seeders refuse to run.
- The app's startup check refuses to start if the DB role has SUPERUSER or BYPASSRLS.

## Secrets added in Phase 5

`MFA_ENCRYPTION_KEY` (64 hex characters = 32 random bytes) encrypts authenticator-app secrets.
Store it in Secrets Manager. **Never rotate it by simply replacing it**: existing two-factor
setups would stop working. Rotation needs a re-encryption job (values carry a `v1.` prefix for this).

## Secrets added in Phase 6.2

`KYC_ENCRYPTION_KEY` (64 hex characters, `openssl rand -hex 32`) encrypts customers' full PAN
numbers. It must be a **different** key from `MFA_ENCRYPTION_KEY` (the API refuses to start if they
are equal). Store it in Secrets Manager. The same rotation warning applies: replacing it without a
re-encryption job makes stored PANs unreadable (masked copies and everything else keep working).
Existing environments must add it before deploying 6.2, otherwise the API will not start.
