import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProcurementHome } from '@/features/procurement/procurement-home';

export const metadata: Metadata = { title: 'Procurement' };

export default function ProcurementPage() {
  return (
    <Suspense>
      <ProcurementHome />
    </Suspense>
  );
}
