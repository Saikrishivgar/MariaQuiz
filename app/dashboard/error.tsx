"use client";

import { AlertCircle, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function DashboardError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  return (
    <Card className="border-red-200">
      <CardHeader>
        <div className="flex items-center gap-2 text-red-700">
          <AlertCircle className="h-5 w-5" />
          <CardTitle className="text-red-900">
            Workspace Error Encountered
          </CardTitle>
        </div>
        <CardDescription>
          {error.message ||
            "An unexpected error occurred while loading your educator workspace."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button type="button" variant="outline" size="sm" onClick={reset}>
          <RotateCcw className="h-4 w-4" />
          Retry Loading
        </Button>
      </CardContent>
    </Card>
  );
}

