import {
  createClient as createSupabaseJsClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

import {
  RoundRobinLoadBalancer,
  type LoadBalancerExecuteOptions,
  type LoadBalancerHealthSnapshot,
  type LoadBalancerNodeInput,
  type LoadBalancerOperationKind,
} from "@/lib/backend/load-balancer";
import {
  getSupabasePoolSize,
  getSupabasePublicEnv,
  getSupabaseReadReplicaUrls,
} from "@/lib/supabase/env";
import type { Database } from "@/types/database";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/backend/supabase-pool.ts must only be imported on the server."
  );
}

interface GlobalSupabasePoolState {
  signature: string;
  balancer: RoundRobinLoadBalancer<SupabaseClient<Database>>;
}

const globalForPool = globalThis as typeof globalThis & {
  __mariaquizSupabasePool?: GlobalSupabasePoolState;
};

function createPooledFetch(): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    if (!headers.has("Connection")) {
      headers.set("Connection", "keep-alive");
    }
    return fetch(input, {
      ...init,
      headers,
      cache: "no-store",
    });
  };
}

function buildWorkerClient(
  url: string,
  publishableKey: string
): SupabaseClient<Database> {
  return createSupabaseJsClient<Database>(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: createPooledFetch(),
    },
  });
}

function getOrCreatePool(): RoundRobinLoadBalancer<SupabaseClient<Database>> {
  const { url: primaryUrl, publishableKey } = getSupabasePublicEnv();
  const replicaUrls = getSupabaseReadReplicaUrls();
  const poolSize = getSupabasePoolSize();
  const signature = `${primaryUrl}|${replicaUrls.join(",")}|${poolSize}|${publishableKey.slice(0, 8)}`;

  if (
    globalForPool.__mariaquizSupabasePool &&
    globalForPool.__mariaquizSupabasePool.signature === signature
  ) {
    return globalForPool.__mariaquizSupabasePool.balancer;
  }

  const nodes: LoadBalancerNodeInput<SupabaseClient<Database>>[] = [];

  // Primary worker slots (serve both read and write traffic via round-robin)
  for (let i = 1; i <= poolSize; i += 1) {
    nodes.push({
      id: `primary-${i}`,
      role: "primary",
      url: primaryUrl,
      client: buildWorkerClient(primaryUrl, publishableKey),
    });
  }

  // Optional read-replica worker slots (serve read traffic only)
  replicaUrls.forEach((replicaUrl, index) => {
    const replicaWorkers = Math.max(1, Math.min(2, poolSize));
    for (let w = 1; w <= replicaWorkers; w += 1) {
      nodes.push({
        id: `replica-${index + 1}-${w}`,
        role: "replica",
        url: replicaUrl,
        client: buildWorkerClient(replicaUrl, publishableKey),
      });
    }
  });

  const balancer = new RoundRobinLoadBalancer(nodes, {
    failureThreshold: 3,
    cooldownMs: 15_000,
    defaultTimeoutMs: 10_000,
  });

  globalForPool.__mariaquizSupabasePool = {
    signature,
    balancer,
  };

  return balancer;
}

/**
 * Selects the next stateless Supabase client worker using Round-Robin load balancing.
 * - `"write"` strictly selects a healthy primary node.
 * - `"read"` selects across healthy primary and optional read-replica nodes.
 */
export function getPooledSupabaseClient(
  kind: LoadBalancerOperationKind = "read"
): SupabaseClient<Database> {
  return getOrCreatePool().selectNode(kind).client;
}

/**
 * Executes a database operation against the Round-Robin Supabase worker pool
 * with circuit-breaking, timeout enforcement, and automatic failover on transient errors.
 */
export function executeWithLoadBalancer<R>(
  kind: LoadBalancerOperationKind,
  operation: (client: SupabaseClient<Database>) => Promise<R>,
  options?: LoadBalancerExecuteOptions
): Promise<R> {
  return getOrCreatePool().execute(
    kind,
    (node) => operation(node.client),
    options
  );
}

/**
 * Returns sanitized telemetry for the pooled Round-Robin load balancer.
 * Safe for `/api/v1/health` (never exposes keys or secrets).
 */
export function getBackendPoolHealth(): LoadBalancerHealthSnapshot {
  try {
    return getOrCreatePool().getHealthSnapshot();
  } catch {
    return {
      strategy: "round-robin",
      totalNodes: 0,
      primaryNodes: 0,
      replicaNodes: 0,
      healthyNodes: 0,
      readCursor: 0,
      writeCursor: 0,
      nodes: [],
    };
  }
}
