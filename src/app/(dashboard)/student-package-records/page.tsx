"use client";

import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect, Suspense } from "react";
import { StudentPackageRecords } from "../../../components/StudentPackageRecords";
import { useCentre } from "../../../context/CentreContext";

export default function StudentPackageRecordsPage() {
  const { data: session, status } = useSession();
  const { activeCentre } = useCentre();
  const router = useRouter();

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
    }
  }, [status, router]);

  if (status === "loading" || !session) return null;

  const currentUser = session.user as any;

  return (
    <Suspense fallback={<div className="p-10 text-center text-muted-custom">Loading Student Package Records...</div>}>
      <StudentPackageRecords currentUser={currentUser} activeCentre={activeCentre} />
    </Suspense>
  );
}
