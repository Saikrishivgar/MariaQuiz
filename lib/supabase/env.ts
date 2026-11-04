/**
 * Supabase environment configuration and validation helpers.
 * Strictly separates public publishable credentials from server-only secret keys.
 * Normal browser and SSR authentication ONLY require NEXT_PUBLIC_SUPABASE_URL
 * and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY — never SUPABASE_SECRET_KEY.
 */

export interface SupabasePublicEnv {
  readonly url: string;
  readonly publishableKey: string;
}

function readCleanedEnv(value: string | undefined): string {
  return value ? value.trim() : "";
}

/**
 * Checks whether the public Supabase URL and publishable key are configured.
 */
export function isSupabaseConfigured(): boolean {
  const url = readCleanedEnv(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const publishableKey =
    readCleanedEnv(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) ||
    readCleanedEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  if (!url || !publishableKey) {
    return false;
  }

  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Retrieves validated public Supabase environment variables.
 * Safe for both browser and server contexts. Does not require SUPABASE_SECRET_KEY.
 */
export function getSupabasePublicEnv(): SupabasePublicEnv {
  const rawUrl = readCleanedEnv(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const publishableKey =
    readCleanedEnv(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) ||
    readCleanedEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  if (!rawUrl || !publishableKey) {
    throw new Error(
      "Missing Supabase public environment variables. Please configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local."
    );
  }

  const url = rawUrl.replace(/\/+$/, "");

  return {
    url,
    publishableKey,
  };
}

/**
 * Retrieves the privileged Supabase secret key.
 * SERVER-ONLY: Reserved exclusively for privileged admin operations (never used
 * for standard teacher browser/SSR registration or login).
 */
export function getSupabaseSecretKey(): string {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: SUPABASE_SECRET_KEY must never be accessed in browser code."
    );
  }

  const secretKey = readCleanedEnv(process.env.SUPABASE_SECRET_KEY);

  if (!secretKey) {
    throw new Error(
      "Missing SUPABASE_SECRET_KEY environment variable for privileged server-side operation."
    );
  }

  return secretKey;
}
