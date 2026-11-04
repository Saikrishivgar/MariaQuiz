import Link from "next/link";
import { ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { siteConfig } from "@/lib/config";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 w-full border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white shadow-2xs ring-1 ring-indigo-950/10">
            <ShieldCheck className="h-4.5 w-4.5 text-indigo-200" />
          </div>
          <div className="flex flex-col">
            <span className="text-base font-semibold tracking-tight text-slate-900">
              {siteConfig.name}
            </span>
            <span className="text-[11px] font-medium text-slate-500">
              Assessment &amp; Examination Platform
            </span>
          </div>
        </Link>

        <div className="flex items-center gap-2.5">
          <Badge variant="outline" className="hidden font-mono text-[11px] md:inline-flex">
            v{siteConfig.version}
          </Badge>
          <Button asChild variant="secondary" size="sm">
            <Link href="/join">Join with Game PIN</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/login">Teacher Login</Link>
          </Button>
          <Button asChild variant="indigo" size="sm">
            <Link href="/signup">Create Account</Link>
          </Button>
        </div>
      </div>
    </header>
  );
}
