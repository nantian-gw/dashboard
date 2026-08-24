"use client";

import type { ReactNode } from "react";
import { AlertCircle, Inbox, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

type PageStateVariant = "error" | "empty" | "loading";

interface PageStateProps {
  variant: PageStateVariant;
  title: string;
  description?: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

const stateIcons = {
  error: AlertCircle,
  empty: Inbox,
  loading: Loader2,
} as const;

export function PageStateCard({
  variant,
  title,
  description,
  detail,
  actionLabel,
  onAction,
  className,
}: PageStateProps) {
  const Icon = stateIcons[variant];
  const iconClassName =
    variant === "error"
      ? "text-destructive"
      : variant === "loading"
        ? "animate-spin text-muted-foreground"
        : "text-muted-foreground";

  return (
    <Card className={cn("border-dashed shadow-none", className)}>
      <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
        <Icon className={cn("h-8 w-8", iconClassName)} />
        <div className="space-y-1">
          <p className="font-medium">{title}</p>
          {description && (
            <p className="max-w-xl text-sm text-muted-foreground">{description}</p>
          )}
        </div>
        {detail && (
          <p className="max-w-xl rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            {detail}
          </p>
        )}
        {onAction && actionLabel && (
          <Button variant="outline" size="sm" onClick={onAction}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" />
            {actionLabel}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

interface EmptyTableRowProps {
  colSpan: number;
  title: string;
  description?: string;
  children?: ReactNode;
}

export function EmptyTableRow({
  colSpan,
  title,
  description,
  children,
}: EmptyTableRowProps) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} className="py-10">
        <div className="flex flex-col items-center justify-center gap-2 text-center">
          <Inbox className="h-7 w-7 text-muted-foreground" />
          <p className="font-medium">{title}</p>
          {description && (
            <p className="max-w-md text-sm text-muted-foreground">{description}</p>
          )}
          {children}
        </div>
      </TableCell>
    </TableRow>
  );
}
