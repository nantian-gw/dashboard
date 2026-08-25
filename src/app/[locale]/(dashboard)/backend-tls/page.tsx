"use client";

import { useTranslations } from "next-intl";
import { useBackendTls } from "@/hooks/use-api/use-gateways";
import type { BackendTlsPolicyRow } from "@/lib/admin-models";
import { LocalizedLink } from "@/components/dashboard/localized-link";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { EmptyTableRow, PageStateCard } from "@/components/dashboard/page-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Plus } from "lucide-react";

export default function BackendTlsPage() {
  const t = useTranslations();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">{t("pages.backendtls.title")}</h1>
        <p className="text-muted-foreground">{t("pages.backendtls.subtitle")}</p>
      </div>
      <BackendTlsContent />
    </div>
  );
}

function BackendTlsContent() {
  const t = useTranslations();
  const { data, isLoading, error, refetch } = useBackendTls();

  const rows = Array.isArray(data) ? data : data?.policies || [];

  if (isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }

  if (error) {
    return (
      <PageStateCard
        variant="error"
        title={t("states.load_failed")}
        description={t("states.load_failed_description")}
        detail={(error as Error).message}
        actionLabel={t("states.retry")}
        onAction={() => void refetch()}
      />
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">
          BackendTLSPolicy ({rows.length})
        </CardTitle>
        <LocalizedLink href="/backend-tls/create">
          <Button size="sm">
            <Plus className="h-4 w-4 mr-1" />
            {t("actions.create_backend_tls")}
          </Button>
        </LocalizedLink>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("labels.name")}</TableHead>
              <TableHead>{t("labels.namespace")}</TableHead>
              <TableHead>{t("labels.target_ref")}</TableHead>
              <TableHead>{t("labels.ca_certificate")}</TableHead>
              <TableHead>{t("labels.status")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((policy: BackendTlsPolicyRow, idx: number) => (
              <TableRow key={idx}>
                <TableCell className="font-medium">
                  <LocalizedLink href={`/backend-tls/${policy.namespace}/${policy.name}`} className="hover:underline text-primary">
                    {policy.name}
                  </LocalizedLink>
                </TableCell>
                <TableCell>{policy.namespace}</TableCell>
                <TableCell className="text-sm">
                  {policy.targetRef
                    ? `${policy.targetRef.kind}/${policy.targetRef.name}`
                    : "—"}
                </TableCell>
                <TableCell className="font-mono text-sm">
                  {policy.caCertificate || "—"}
                </TableCell>
                <TableCell>
                  <StatusBadge status={policy.status || "Unknown"} />
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && (
              <EmptyTableRow
                colSpan={5}
                title={t("states.no_data")}
                description={t("states.no_results_description")}
              />
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
