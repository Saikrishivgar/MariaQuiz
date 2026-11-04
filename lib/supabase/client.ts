import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabasePublicEnv } from "@/lib/supabase/env";
import type { Database } from "@/types/database";

/**
 * Creates a typed Supabase client for Client Components (browser execution).
 * Uses only public publishable credentials and enforces PostgreSQL Row Level Security (RLS).
 */
export function createClient(): SupabaseClient<Database> {
  const { url, publishableKey } = getSupabasePublicEnv();

  return createBrowserClient<Database>(
    url,
    publishableKey
  ) as unknown as SupabaseClient<Database>;
}
