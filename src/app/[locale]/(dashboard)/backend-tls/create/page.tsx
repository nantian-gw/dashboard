"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const BackendTlsForm = dynamic(() => import("@/components/resources/backendtls-form").then((mod) => mod.BackendTlsForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateBackendTlsPage() {
  const { push } = useLocalizedDashboardRouter();
  return <BackendTlsForm mode="create" onSuccess={() => push("/backend-tls")} />;
}
