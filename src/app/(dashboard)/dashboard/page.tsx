"use client";

import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function DashboardRedirectPage() {
  const { data: session, status } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "loading") return;
    if (status === "unauthenticated" || !session?.user) {
      router.replace("/login");
      return;
    }

    const role = (session.user as { role?: string }).role;
    if (role === "front_desk") {
      router.replace("/action-centre");
    } else if (role === "coach") {
      router.replace("/");
    } else {
      router.replace("/analytics");
    }
  }, [status, session, router]);

  return null;
}
