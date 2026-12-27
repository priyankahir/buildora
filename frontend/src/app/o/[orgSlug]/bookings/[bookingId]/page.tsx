import type { Metadata } from 'next';
import { BookingDetail } from '@/features/bookings/booking-detail';

export const metadata: Metadata = { title: 'Booking' };

export default async function BookingPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  return <BookingDetail bookingId={bookingId} />;
}
