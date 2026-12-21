"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { PageLoader } from "@/components/ui";

/** Members moved to the society (the same list for every year): old links land there. */
export default function YearMembersRedirect() {
  const params = useParams();
  const router = useRouter();
  const societyId = params.id as string;
  useEffect(() => {
    router.replace(`/society/${societyId}/members`);
  }, [router, societyId]);
  return (
    <div className="page">
      <PageLoader />
    </div>
  );
}
