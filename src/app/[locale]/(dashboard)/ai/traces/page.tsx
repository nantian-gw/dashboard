"use client";

import { useTranslations } from "next-intl";
import { useAITraces } from "@/hooks/use-api/use-ai";
import { TraceRow } from "@/components/ai/trace-row";
import { EmptyTableRow, PageStateCard } from "@/components/dashboard/page-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";

export default function AITracesPage() {
  const t = useTranslations();
  const { data, isLoading, error, refetch } = useAITraces();

  const traces = Array.isArray(data) ? data : [];

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">{t("pages.ai.traces.title")}</h1>
          <p className="text-muted-foreground">{t("pages.ai.traces.subtitle")}</p>
        </div>
        <Card>
          <CardContent className="py-4">
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">{t("pages.ai.traces.title")}</h1>
          <p className="text-muted-foreground">{t("pages.ai.traces.subtitle")}</p>
        </div>
        <PageStateCard
          variant="error"
          title={t("states.load_failed")}
          description={t("states.load_failed_description")}
          detail={(error as Error).message}
          actionLabel={t("states.retry")}
          onAction={() => void refetch()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">{t("pages.ai.traces.title")}</h1>
        <p className="text-muted-foreground">{t("pages.ai.traces.subtitle")}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("ai.traces")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("ai.id")}</TableHead>
                <TableHead>{t("ai.model")}</TableHead>
                <TableHead>{t("ai.duration")}</TableHead>
                <TableHead>{t("ai.tokens")}</TableHead>
                <TableHead>{t("ai.status")}</TableHead>
                <TableHead>{t("ai.timestamp")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {traces.map((trace) => (
                <TraceRow key={trace.id} trace={trace} />
              ))}
              {traces.length === 0 && (
                <EmptyTableRow
                  colSpan={6}
                  title={t("states.no_data")}
                  description={t("states.no_results_description")}
                />
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
