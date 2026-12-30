import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProcurementHome } from '@/features/procurement/procurement-home';

export const metadata: Metadata = { title: 'New purchase request' };

/** Target of the header's "New → Purchase request" shortcut: the list with the dialog open. */
export default function NewPurchaseRequestPage() {
  return (
    <Suspense>
      <ProcurementHome startCreating />
    </Suspense>
  );
}
