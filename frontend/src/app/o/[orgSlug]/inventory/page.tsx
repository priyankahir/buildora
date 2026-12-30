import type { Metadata } from 'next';
import { InventoryHome } from '@/features/stock/inventory-home';

export const metadata: Metadata = { title: 'Inventory & materials' };

export default function InventoryPage() {
  return <InventoryHome />;
}
