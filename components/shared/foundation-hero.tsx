"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Layers,
  Server,
  Shield,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { siteConfig } from "@/lib/config";
import type { FoundationPillar } from "@/types";

const FOUNDATION_PILLARS: readonly FoundationPillar[] = [
  {
    id: "app-router",
    title: "Hybrid Rendering Architecture",
    subtitle: "Next.js 16 App Router",
    description:
      "React Server Components by default with selective SSR, SSG, and interactive Client Components.",
    status: "Ready",
  },
  {
    id: "supabase-backend",
    title: "Supabase Backend Infrastructure",
    subtitle: "PostgreSQL • Auth • Realtime",
    description:
      "SSR cookie authentication, Row Level Security (RLS), teacher accounts, PIN-based student sessions, and live multiplayer channels.",
    status: "Ready",
  },
  {
    id: "service-foundation",
    title: "Auth & Service Architecture",
    subtitle: "Zod Validation & Route Guards",
    description:
      "Typed teacher auth & profile services, cryptographic student session tokens, and protected educator route groups.",
    status: "Ready",
  },
];

export function FoundationHero() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-10">
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
        className="rounded-2xl border border-slate-200/90 bg-white p-8 shadow-2xs sm:p-12"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <Badge variant="indigo">
            <Shield className="h-3.5 w-3.5" />
            {siteConfig.name} Platform
          </Badge>
          <Badge variant="success">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Phase 5 Auth &amp; Services Ready
          </Badge>
        </div>

        <h1 className="mt-6 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
          Welcome to {siteConfig.name}
        </h1>

        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
          {siteConfig.description}
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Button asChild variant="indigo">
            <Link href="/signup">
              Create Educator Account
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/login">Teacher Sign In</Link>
          </Button>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-3 border-t border-slate-100 pt-6 sm:grid-cols-3">
          <div className="flex items-center gap-2.5 text-xs text-slate-600">
            <Server className="h-4 w-4 text-indigo-900" />
            <span>
              <strong className="font-semibold text-slate-800">Runtime:</strong>{" "}
              Next.js 16 App Router
            </span>
          </div>
          <div className="flex items-center gap-2.5 text-xs text-slate-600">
            <Database className="h-4 w-4 text-indigo-900" />
            <span>
              <strong className="font-semibold text-slate-800">Backend:</strong>{" "}
              Supabase SSR &amp; Auth
            </span>
          </div>
          <div className="flex items-center gap-2.5 text-xs text-slate-600">
            <Layers className="h-4 w-4 text-emerald-700" />
            <span>
              <strong className="font-semibold text-slate-800">Status:</strong>{" "}
              Phase 5 Ready
            </span>
          </div>
        </div>
      </motion.section>

      <section
        aria-label="Architectural Foundation"
        className="grid grid-cols-1 gap-4 md:grid-cols-3"
      >
        {FOUNDATION_PILLARS.map((pillar) => (
          <Card key={pillar.id} className="flex flex-col justify-between">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-indigo-900">
                  {pillar.subtitle}
                </span>
                <Badge variant="secondary" className="text-[11px]">
                  {pillar.status}
                </Badge>
              </div>
              <CardTitle className="pt-1 text-base">{pillar.title}</CardTitle>
            </CardHeader>
            <CardContent>
              <CardDescription>{pillar.description}</CardDescription>
            </CardContent>
          </Card>
        ))}
      </section>
    </div>
  );
}
