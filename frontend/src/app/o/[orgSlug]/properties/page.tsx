import type { Route } from 'next';
import { redirect } from 'next/navigation';

/** "Properties & Inventory" lives inside each project (availability chart and units). */
export default async function PropertiesPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  redirect(`/o/${encodeURIComponent(orgSlug)}/projects` as Route);
}
