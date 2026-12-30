import type { Metadata } from 'next';
import { ItemLedger } from '@/features/stock/item-ledger';

export const metadata: Metadata = { title: 'Inventory item' };

export default async function InventoryItemPage({
  params,
}: {
  params: Promise<{ itemId: string }>;
}) {
  const { itemId } = await params;
  return <ItemLedger itemId={itemId} />;
}
