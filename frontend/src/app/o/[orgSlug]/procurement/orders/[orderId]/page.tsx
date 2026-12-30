import type { Metadata } from 'next';
import { PurchaseOrderDetail } from '@/features/procurement/order-detail';

export const metadata: Metadata = { title: 'Purchase order' };

export default async function PurchaseOrderPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  return <PurchaseOrderDetail orderId={orderId} />;
}
