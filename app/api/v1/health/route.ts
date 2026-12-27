import { NextResponse } from "next/server";

import { getBackendPoolHealth } from "@/lib/backend/supabase-pool";
import {
  sessionMutex,
  snapshotCache,
  snapshotSingleflight,
} from "@/lib/backend/synchronization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    {
      status: "ok",
      timestamp: new Date().toISOString(),
      loadBalancer: getBackendPoolHealth(),
      synchronization: {
        mutex: sessionMutex.stats(),
        singleflight: snapshotSingleflight.stats(),
        cache: snapshotCache.stats(),
      },
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
