"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const ReferenceGrantForm = dynamic(() => import("@/components/resources/referencegrant-form").then((mod) => mod.ReferenceGrantForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateReferenceGrantPage() {
  const { push } = useLocalizedDashboardRouter();
  return <ReferenceGrantForm mode="create" onSuccess={() => push("/reference-grants")} />;
}
