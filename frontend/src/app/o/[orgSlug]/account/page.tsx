import type { Metadata } from 'next';
import { MyProfile } from '@/features/account/my-profile';

export const metadata: Metadata = { title: 'My profile' };

export default function AccountPage() {
  return <MyProfile />;
}
