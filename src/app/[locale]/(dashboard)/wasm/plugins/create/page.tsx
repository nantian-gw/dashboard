"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const WasmPluginForm = dynamic(() => import("@/components/resources/wasmplugin-form").then((mod) => mod.WasmPluginForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateWasmPluginPage() {
  const { push } = useLocalizedDashboardRouter();
  return (
    <WasmPluginForm
      mode="create"
      onSuccess={() => push("/wasm/plugins")}
    />
  );
}
