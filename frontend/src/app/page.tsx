import { redirect } from 'next/navigation';

/** Signed-in visitors land on their workspaces (proxy.ts sends others to /login). */
export default function HomePage() {
  redirect('/select-organization');
}
