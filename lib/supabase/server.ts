import { createServerClient, type CookieOptions } from "@supabase/ssr";
import {
  createClient as createSupabaseJsClient,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { cookies } from "next/headers";

import {
  getSupabasePublicEnv,
  getSupabaseSecretKey,
  isSupabaseConfigured,
} from "@/lib/supabase/env";
import type { Database } from "@/types/database";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/supabase/server.ts must only be imported in Server Components, Server Actions, or Route Handlers."
  );
}

/**
 * Creates a cookie-backed Supabase server client for Next.js 16 Server Components,
 * Server Actions, and Route Handlers following official @supabase/ssr patterns.
 */
export async function createClient(): Promise<SupabaseClient<Database>> {
  const { url, publishableKey } = getSupabasePublicEnv();
  const cookieStore = await cookies();

  return createServerClient<Database>(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(
        cookiesToSet: { name: string; value: string; options: CookieOptions }[]
      ) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // `setAll` can be invoked from a Server Component where mutating
          // cookies is disallowed during rendering. The root request proxy
          // (`proxy.ts` -> `lib/supabase/middleware.ts`) handles refreshing
          // and persisting auth session cookies on incoming requests.
        }
      },
    },
  }) as unknown as SupabaseClient<Database>;
}

/**
 * Creates a privileged server-only Supabase admin client using SUPABASE_SECRET_KEY.
 * Reserved strictly for trusted server-side operations such as grading student
 * submissions against protected answer keys without exposing answers to clients.
 */
export function createServiceRoleClient(): SupabaseClient<Database> {
  const { url } = getSupabasePublicEnv();
  const secretKey = getSupabaseSecretKey();

  return createSupabaseJsClient<Database>(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export interface SupabaseConnectionStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly message: string;
}

/**
 * Verifies whether Supabase credentials are configured and, when present,
 * tests connectivity against the Supabase PostgreSQL database.
 */
export async function verifyDatabaseConnection(): Promise<SupabaseConnectionStatus> {
  if (!isSupabaseConfigured()) {
    return {
      configured: false,
      connected: false,
      message:
        "Supabase credentials are not yet configured in environment variables (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY).",
    };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase
      .from("profiles")
      .select("id", { head: true, count: "exact" })
      .limit(1);

    if (error) {
      return {
        configured: true,
        connected: false,
        message: `Supabase reachable, awaiting schema migration or policy configuration (${error.message}).`,
      };
    }

    return {
      configured: true,
      connected: true,
      message: "Connected to Supabase PostgreSQL database.",
    };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : "Unknown connection error";
    return {
      configured: true,
      connected: false,
      message: `Failed to connect to Supabase: ${errorMessage}`,
    };
  }
}
