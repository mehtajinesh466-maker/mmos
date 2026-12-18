import { redirect } from 'next/navigation';
import { getServerSession } from 'next-auth/next';
import { cookies } from 'next/headers';
import { authOptions } from '../../../lib/auth';
import prisma from '../../../lib/prisma';

export default async function DashboardRedirectPage() {
  let role: string | undefined;

  const cookieStore = await cookies();
  const cookieUserId = cookieStore.get('mmos_active_user_id')?.value;
  if (cookieUserId) {
    const user = await prisma.user.findUnique({
      where: { id: cookieUserId },
      select: { role: true }
    });
    role = user?.role;
  }

  if (!role) {
    const session = await getServerSession(authOptions);
    role = (session?.user as { role?: string } | undefined)?.role;
  }

  if (!role) {
    redirect('/login');
  }

  if (role === 'front_desk') {
    redirect('/action-centre');
  }

  if (role === 'coach') {
    redirect('/');
  }

  redirect('/analytics');
}
