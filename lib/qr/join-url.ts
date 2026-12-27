/**
 * Validated Application Base URL & Student QR Join URL Utilities.
 *
 * Security & Production Guarantees:
 * 1. Always produces an absolute URL (`https://<domain>/join?pin=123456` in production).
 * 2. Never allows `localhost`, `127.0.0.1`, `0.0.0.0`, or `::1` in production.
 * 3. Never allows a Supabase backend URL (`*.supabase.co` or `NEXT_PUBLIC_SUPABASE_URL`)
 *    to be mistakenly used as the frontend application URL.
 * 4. Never embeds student session tokens, secret keys, or answer keys in QR URLs —
 *    exposes ONLY `/join?pin=<6-digit-pin>`.
 */

const SIX_DIGIT_PIN_REGEX = /^[0-9]{6}$/;

export interface BaseUrlValidationOptions {
  readonly isProduction?: boolean;
  readonly supabaseUrl?: string | null;
  readonly allowBareHostname?: boolean;
}

export interface ResolveBaseUrlOptions {
  readonly explicitBaseUrl?: string | null;
  readonly requestOrigin?: string | null;
  readonly browserOrigin?: string | null;
  readonly isProduction?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface BuildStudentJoinUrlParams {
  readonly gamePin: string;
  readonly baseUrl?: string | null;
  readonly fallbackOrigin?: string | null;
  readonly isProduction?: boolean;
  readonly supabaseUrl?: string | null;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export function isProductionRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  if (env.VERCEL_ENV) {
    return env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview";
  }
  return env.NODE_ENV === "production";
}

export function isLocalhostHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower.endsWith(".localhost")
  );
}

export function isSupabaseBackendHostname(
  hostname: string,
  configuredSupabaseUrl?: string | null
): boolean {
  const lower = hostname.trim().toLowerCase();
  if (
    lower.endsWith(".supabase.co") ||
    lower.endsWith(".supabase.in") ||
    lower === "supabase.co"
  ) {
    return true;
  }

  const candidateSupabase =
    configuredSupabaseUrl?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (candidateSupabase) {
    try {
      const supaHost = new URL(candidateSupabase).hostname.toLowerCase();
      if (supaHost && lower === supaHost) {
        return true;
      }
    } catch {
      // Ignore malformed env var here
    }
  }

  return false;
}

/**
 * Validates and normalizes an application base URL to its clean origin
 * (e.g. `https://mariaquiz.vercel.app` or `http://localhost:3000` in dev).
 */
export function normalizeAndValidateBaseUrl(
  rawUrl: string,
  options: BaseUrlValidationOptions = {}
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Application base URL cannot be empty.");
  }

  if (trimmed.startsWith("/")) {
    throw new Error(
      "QR join base URL must be an absolute URL, not a relative path."
    );
  }

  let candidate = trimmed;
  if (
    options.allowBareHostname &&
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)
  ) {
    const hostOnly = candidate.split("/")[0] ?? "";
    const protocol = isLocalhostHostname(hostOnly.split(":")[0] ?? "")
      ? "http://"
      : "https://";
    candidate = `${protocol}${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid application base URL: "${trimmed}".`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported URL protocol "${parsed.protocol}". Expected http: or https:.`
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error("Application base URL must not contain credentials.");
  }

  const isProd = options.isProduction ?? isProductionRuntime();

  if (isSupabaseBackendHostname(parsed.hostname, options.supabaseUrl)) {
    throw new Error(
      `Invalid application base URL "${parsed.origin}": points to a Supabase backend host instead of the MariaQuiz web domain.`
    );
  }

  if (isProd && isLocalhostHostname(parsed.hostname)) {
    throw new Error(
      `Invalid production base URL "${parsed.origin}": localhost URLs are forbidden in production.`
    );
  }

  if (isProd && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid production base URL "${parsed.origin}": HTTPS is required in production.`
    );
  }

  return parsed.origin;
}

/**
 * Resolves the canonical application base URL across local development and
 * Vercel production/preview deployments. Automatically skips an accidental
 * `localhost` env value in production when a valid Vercel/request/browser HTTPS
 * domain is available.
 */
export function resolveApplicationBaseUrl(
  options: ResolveBaseUrlOptions = {}
): string {
  const env = options.env ?? process.env;
  const isProd = options.isProduction ?? isProductionRuntime(env);
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL ?? null;

  const candidates: Array<{ value: string | null | undefined; bareOk: boolean }> =
    [
      { value: options.explicitBaseUrl, bareOk: false },
      { value: env.NEXT_PUBLIC_APP_URL, bareOk: false },
      { value: env.VERCEL_PROJECT_PRODUCTION_URL, bareOk: true },
      { value: env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL, bareOk: true },
      { value: env.VERCEL_URL, bareOk: true },
      { value: env.NEXT_PUBLIC_VERCEL_URL, bareOk: true },
      { value: options.requestOrigin, bareOk: false },
      { value: options.browserOrigin, bareOk: false },
    ];

  for (const item of candidates) {
    if (!item.value || !item.value.trim()) continue;
    try {
      return normalizeAndValidateBaseUrl(item.value, {
        isProduction: isProd,
        supabaseUrl,
        allowBareHostname: item.bareOk,
      });
    } catch {
      // Try next valid candidate (e.g., if NEXT_PUBLIC_APP_URL was left as localhost on Vercel)
    }
  }

  if (!isProd) {
    return "http://localhost:3000";
  }

  throw new Error(
    "Unable to resolve a valid HTTPS production domain for MariaQuiz. Set NEXT_PUBLIC_APP_URL to your Vercel production domain (e.g., https://your-app.vercel.app)."
  );
}

/**
 * Builds the validated, absolute student QR join URL:
 * `<origin>/join?pin=<6-digit-pin>`
 *
 * - If `baseUrl` is explicitly provided without `fallbackOrigin`, `baseUrl` is
 *   strictly validated (throwing on relative URLs, `localhost` in production, or
 *   `*.supabase.co` hosts).
 * - If `fallbackOrigin` is also provided (such as `window.location.origin` in browser UI),
 *   an invalid `baseUrl` falls back safely to a validated production origin.
 */
export function buildStudentJoinUrl(params: BuildStudentJoinUrlParams): string {
  const cleanPin = params.gamePin.trim();
  if (!SIX_DIGIT_PIN_REGEX.test(cleanPin)) {
    throw new Error(
      `Invalid Game PIN "${params.gamePin}". Expected a 6-digit numeric PIN.`
    );
  }

  const env = params.env ?? process.env;
  const isProd = params.isProduction ?? isProductionRuntime(env);
  const supabaseUrl =
    params.supabaseUrl !== undefined
      ? params.supabaseUrl
      : (env.NEXT_PUBLIC_SUPABASE_URL ?? null);

  let validatedOrigin: string;

  if (params.baseUrl !== undefined && params.baseUrl !== null) {
    try {
      validatedOrigin = normalizeAndValidateBaseUrl(params.baseUrl, {
        isProduction: isProd,
        supabaseUrl,
        allowBareHostname: false,
      });
    } catch (primaryErr) {
      if (params.fallbackOrigin) {
        validatedOrigin = normalizeAndValidateBaseUrl(params.fallbackOrigin, {
          isProduction: isProd,
          supabaseUrl,
          allowBareHostname: false,
        });
      } else {
        throw primaryErr;
      }
    }
  } else {
    validatedOrigin = resolveApplicationBaseUrl({
      browserOrigin: params.fallbackOrigin,
      isProduction: isProd,
      env,
    });
  }

  const joinUrl = new URL("/join", validatedOrigin);
  joinUrl.search = "";
  joinUrl.hash = "";
  joinUrl.searchParams.set("pin", cleanPin);

  return joinUrl.toString();
}

/**
 * Extracts and sanitizes a 6-digit Game PIN from a scanned QR URL, relative
 * `/join?pin=...` path, query string, or raw PIN input.
 * Returns `null` if no valid 6-digit PIN is present.
 */
export function extractPinFromJoinUrl(
  rawUrlOrPin: string | null | undefined
): string | null {
  if (!rawUrlOrPin) return null;
  const trimmed = rawUrlOrPin.trim();
  if (!trimmed) return null;

  if (SIX_DIGIT_PIN_REGEX.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = trimmed.startsWith("http://") || trimmed.startsWith("https://")
      ? new URL(trimmed)
      : new URL(
          trimmed.startsWith("?")
            ? `/join${trimmed}`
            : trimmed.startsWith("/")
              ? trimmed
              : `/${trimmed}`,
          "https://mariaquiz.local"
        );

    if (parsed.pathname !== "/join" && parsed.pathname !== "/join/") {
      return null;
    }

    const rawPin = parsed.searchParams.get("pin")?.trim() ?? "";
    return SIX_DIGIT_PIN_REGEX.test(rawPin) ? rawPin : null;
  } catch {
    return null;
  }
}

/**
 * Extracts the public origin from incoming Next.js request headers (`x-forwarded-proto`
 * and `x-forwarded-host` / `host`) for Vercel serverless SSR fallback.
 */
export function extractRequestOriginFromHeaders(headersLike: {
  get(name: string): string | null;
}): string | null {
  const rawHost =
    headersLike.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    headersLike.get("host")?.split(",")[0]?.trim();

  if (!rawHost) return null;

  const hostWithoutPort = rawHost.split(":")[0] ?? "";
  const defaultProto = isLocalhostHostname(hostWithoutPort) ? "http" : "https";
  const rawProto =
    headersLike.get("x-forwarded-proto")?.split(",")[0]?.trim() || defaultProto;
  const cleanProto = rawProto === "http" || rawProto === "https" ? rawProto : defaultProto;

  return `${cleanProto}://${rawHost}`;
}

