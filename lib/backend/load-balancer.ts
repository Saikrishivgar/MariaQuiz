import { isTransientConcurrencyError } from "@/lib/backend/synchronization";

export type LoadBalancerOperationKind = "read" | "write";
export type BackendNodeRole = "primary" | "replica";

export interface LoadBalancerNodeInput<T> {
  readonly id: string;
  readonly role: BackendNodeRole;
  readonly url: string;
  readonly client: T;
}

interface InternalNodeState<T> {
  readonly id: string;
  readonly role: BackendNodeRole;
  readonly url: string;
  readonly client: T;
  healthy: boolean;
  consecutiveFailures: number;
  circuitOpenUntil: number;
  lastFailureAt: number;
  totalRequests: number;
  totalErrors: number;
  avgLatencyMs: number;
}

export interface LoadBalancerNodeHealth {
  readonly id: string;
  readonly role: BackendNodeRole;
  readonly host: string;
  readonly healthy: boolean;
  readonly circuitOpen: boolean;
  readonly consecutiveFailures: number;
  readonly totalRequests: number;
  readonly totalErrors: number;
  readonly avgLatencyMs: number;
}

export interface LoadBalancerHealthSnapshot {
  readonly strategy: "round-robin";
  readonly totalNodes: number;
  readonly primaryNodes: number;
  readonly replicaNodes: number;
  readonly healthyNodes: number;
  readonly readCursor: number;
  readonly writeCursor: number;
  readonly nodes: readonly LoadBalancerNodeHealth[];
}

export interface RoundRobinLoadBalancerOptions {
  readonly failureThreshold?: number;
  readonly cooldownMs?: number;
  readonly defaultTimeoutMs?: number;
  readonly isTransientError?: (error: unknown) => boolean;
  readonly now?: () => number;
}

export interface LoadBalancerExecuteOptions {
  readonly timeoutMs?: number;
  readonly retries?: number;
}

class NodeTimeoutError extends Error {
  readonly status = 504;

  constructor(nodeId: string, timeoutMs: number) {
    super(`Backend node ${nodeId} timed out after ${timeoutMs}ms.`);
    this.name = "NodeTimeoutError";
  }
}

function extractSafeHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return "configured-endpoint";
  }
}

/**
 * Deterministic Round-Robin Load Balancer with per-node circuit breakers,
 * automatic failover, and latency EWMA telemetry.
 *
 * - `"write"` requests strictly round-robin across `"primary"` worker nodes.
 * - `"read"` requests round-robin across both `"primary"` and `"replica"` nodes.
 */
export class RoundRobinLoadBalancer<T> {
  private readonly nodes: InternalNodeState<T>[];
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly isTransientError: (error: unknown) => boolean;
  private readonly now: () => number;

  private readCursor = 0;
  private writeCursor = 0;

  constructor(
    nodes: readonly LoadBalancerNodeInput<T>[],
    options: RoundRobinLoadBalancerOptions = {}
  ) {
    if (nodes.length === 0) {
      throw new Error(
        "RoundRobinLoadBalancer requires at least one backend node."
      );
    }

    const hasPrimary = nodes.some((n) => n.role === "primary");
    if (!hasPrimary) {
      throw new Error(
        "RoundRobinLoadBalancer requires at least one primary node for write operations."
      );
    }

    this.nodes = nodes.map((node) => ({
      ...node,
      healthy: true,
      consecutiveFailures: 0,
      circuitOpenUntil: 0,
      lastFailureAt: 0,
      totalRequests: 0,
      totalErrors: 0,
      avgLatencyMs: 0,
    }));

    this.failureThreshold = Math.max(1, options.failureThreshold ?? 3);
    this.cooldownMs = Math.max(100, options.cooldownMs ?? 15_000);
    this.defaultTimeoutMs = Math.max(100, options.defaultTimeoutMs ?? 10_000);
    this.isTransientError =
      options.isTransientError ?? isTransientConcurrencyError;
    this.now = options.now ?? (() => Date.now());
  }

  private getCandidates(kind: LoadBalancerOperationKind): InternalNodeState<T>[] {
    if (kind === "write") {
      return this.nodes.filter((n) => n.role === "primary");
    }
    return this.nodes;
  }

  private isNodeEligible(
    node: InternalNodeState<T>,
    currentTimeMs: number
  ): boolean {
    if (node.healthy) {
      return true;
    }
    // Half-open automatically after cooldown period expires
    if (currentTimeMs >= node.circuitOpenUntil) {
      return true;
    }
    return false;
  }

  selectNode(
    kind: LoadBalancerOperationKind,
    excludeIds?: ReadonlySet<string>
  ): LoadBalancerNodeInput<T> {
    const candidates = this.getCandidates(kind);
    const currentTimeMs = this.now();
    const count = candidates.length;

    const cursor = kind === "write" ? this.writeCursor : this.readCursor;

    // 1. Deterministic round-robin scan over eligible (healthy or half-open) nodes
    for (let offset = 0; offset < count; offset += 1) {
      const idx = (cursor + offset) % count;
      const node = candidates[idx];
      if (!node || excludeIds?.has(node.id)) {
        continue;
      }
      if (this.isNodeEligible(node, currentTimeMs)) {
        const nextCursor = (idx + 1) % count;
        if (kind === "write") {
          this.writeCursor = nextCursor;
        } else {
          this.readCursor = nextCursor;
        }
        return node;
      }
    }

    // 2. Graceful degradation: if all circuits are open, pick least-recently-failed node
    const remaining = excludeIds
      ? candidates.filter((n) => !excludeIds.has(n.id))
      : candidates;
    const pool = remaining.length > 0 ? remaining : candidates;
    const sorted = [...pool].sort((a, b) => a.lastFailureAt - b.lastFailureAt);
    const fallback = sorted[0] ?? this.nodes[0]!;

    const fallbackIdx = candidates.indexOf(fallback);
    if (fallbackIdx !== -1) {
      const nextCursor = (fallbackIdx + 1) % count;
      if (kind === "write") {
        this.writeCursor = nextCursor;
      } else {
        this.readCursor = nextCursor;
      }
    }

    return fallback;
  }

  private recordSuccess(nodeId: string, latencyMs: number): void {
    const node = this.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    node.healthy = true;
    node.consecutiveFailures = 0;
    node.circuitOpenUntil = 0;
    node.totalRequests += 1;
    node.avgLatencyMs =
      node.totalRequests === 1
        ? Math.round(latencyMs * 100) / 100
        : Math.round((node.avgLatencyMs * 0.8 + latencyMs * 0.2) * 100) / 100;
  }

  private recordFailure(
    nodeId: string,
    latencyMs: number,
    isTransient: boolean
  ): void {
    const node = this.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    node.totalRequests += 1;
    node.totalErrors += 1;
    node.avgLatencyMs =
      node.totalRequests === 1
        ? Math.round(latencyMs * 100) / 100
        : Math.round((node.avgLatencyMs * 0.8 + latencyMs * 0.2) * 100) / 100;

    if (!isTransient) {
      // Application-level errors (validation, duplicate nickname, etc.) do not trip circuit
      return;
    }

    const currentTimeMs = this.now();
    node.consecutiveFailures += 1;
    node.lastFailureAt = currentTimeMs;

    if (node.consecutiveFailures >= this.failureThreshold) {
      node.healthy = false;
      node.circuitOpenUntil = currentTimeMs + this.cooldownMs;
    }
  }

  async execute<R>(
    kind: LoadBalancerOperationKind,
    operation: (node: LoadBalancerNodeInput<T>) => Promise<R>,
    options: LoadBalancerExecuteOptions = {}
  ): Promise<R> {
    const candidates = this.getCandidates(kind);
    const maxAttempts = Math.min(
      Math.max(1, (options.retries ?? Math.min(2, candidates.length - 1)) + 1),
      Math.max(1, candidates.length)
    );
    const timeoutMs = Math.max(50, options.timeoutMs ?? this.defaultTimeoutMs);
    const triedIds = new Set<string>();
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const selected = this.selectNode(kind, triedIds);
      triedIds.add(selected.id);

      const startedAt = this.now();
      let timer: ReturnType<typeof setTimeout> | undefined;

      try {
        const result = await Promise.race<R>([
          operation(selected),
          new Promise<R>((_, reject) => {
            timer = setTimeout(() => {
              reject(new NodeTimeoutError(selected.id, timeoutMs));
            }, timeoutMs);
            if (typeof timer.unref === "function") {
              timer.unref();
            }
          }),
        ]);
        if (timer) clearTimeout(timer);
        this.recordSuccess(selected.id, Math.max(0, this.now() - startedAt));
        return result;
      } catch (err) {
        if (timer) clearTimeout(timer);
        const transient = this.isTransientError(err);
        this.recordFailure(
          selected.id,
          Math.max(0, this.now() - startedAt),
          transient
        );
        lastError = err;

        if (!transient || attempt >= maxAttempts) {
          throw err;
        }
      }
    }

    throw lastError;
  }

  getHealthSnapshot(): LoadBalancerHealthSnapshot {
    const currentTimeMs = this.now();
    let healthyNodes = 0;
    let primaryNodes = 0;
    let replicaNodes = 0;

    const nodesHealth: LoadBalancerNodeHealth[] = this.nodes.map((node) => {
      const circuitOpen = !node.healthy && currentTimeMs < node.circuitOpenUntil;
      if (!circuitOpen) {
        healthyNodes += 1;
      }
      if (node.role === "primary") {
        primaryNodes += 1;
      } else {
        replicaNodes += 1;
      }

      return {
        id: node.id,
        role: node.role,
        host: extractSafeHost(node.url),
        healthy: node.healthy,
        circuitOpen,
        consecutiveFailures: node.consecutiveFailures,
        totalRequests: node.totalRequests,
        totalErrors: node.totalErrors,
        avgLatencyMs: node.avgLatencyMs,
      };
    });

    return {
      strategy: "round-robin",
      totalNodes: this.nodes.length,
      primaryNodes,
      replicaNodes,
      healthyNodes,
      readCursor: this.readCursor,
      writeCursor: this.writeCursor,
      nodes: nodesHealth,
    };
  }
}
