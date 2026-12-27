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

/**
 * Parses optional comma-separated read-replica Supabase URLs for round-robin
 * read load balancing. Invalid URLs are ignored safely.
 */
export function getSupabaseReadReplicaUrls(): readonly string[] {
  const raw = readCleanedEnv(process.env.SUPABASE_READ_REPLICA_URLS);
  if (!raw) {
    return [];
  }

  const seen = new Set<string>();
  const validUrls: string[] = [];

  for (const part of raw.split(",")) {
    const cleaned = part.trim().replace(/\/+$/, "");
    if (!cleaned) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        if (!seen.has(cleaned)) {
          seen.add(cleaned);
          validUrls.push(cleaned);
        }
      }
    } catch {
      // Ignore malformed replica entries
    }
  }

  return validUrls;
}

/**
 * Returns the configured pooled Supabase client worker count, clamped to [1, 16].
 * Defaults to 4.
 */
export function getSupabasePoolSize(): number {
  const raw = readCleanedEnv(process.env.SUPABASE_CLIENT_POOL_SIZE);
  if (!raw) return 4;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) return 4;
  return Math.min(16, Math.max(1, parsed));
}
