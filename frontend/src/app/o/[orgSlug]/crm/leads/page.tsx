import type { Route } from 'next';
import { redirect } from 'next/navigation';

/** The leads list lives on the CRM page. */
export default async function LeadsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  redirect(`/o/${encodeURIComponent(orgSlug)}/crm` as Route);
}
