import type { Metadata } from 'next';
import { StockDocumentDetail } from '@/features/stock/stock-document-detail';

export const metadata: Metadata = { title: 'Stock movement' };

export default async function StockMovementPage({
  params,
}: {
  params: Promise<{ documentId: string }>;
}) {
  const { documentId } = await params;
  return <StockDocumentDetail documentId={documentId} />;
}
