import { redirect } from 'next/navigation';
import type { Route } from 'next';

export default async function SettingsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  redirect(`/o/${encodeURIComponent(orgSlug)}/settings/members` as Route);
}
