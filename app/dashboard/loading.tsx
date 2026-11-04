import { Loader2 } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";

export default function DashboardLoading() {
  return (
    <Card className="border-slate-200/80">
      <CardContent className="flex flex-col items-center justify-center py-16 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-indigo-900" />
        <p className="mt-3 text-sm font-semibold text-slate-800">
          Loading educator workspace...
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Verifying teacher credentials and synchronizing records.
        </p>
      </CardContent>
    </Card>
  );
}

