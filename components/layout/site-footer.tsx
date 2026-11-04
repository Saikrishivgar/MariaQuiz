import { siteConfig } from "@/lib/config";

export function SiteFooter() {
  return (
    <footer className="border-t border-slate-200/80 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 py-6 text-xs text-slate-500 sm:flex-row sm:px-6 lg:px-8">
        <p className="font-medium text-slate-600">
          {siteConfig.name} &mdash; {siteConfig.tagline}
        </p>
        <p className="font-mono text-[11px] text-slate-400">
          {siteConfig.phase} &bull; Next.js App Router (SSR / RSC)
        </p>
      </div>
    </footer>
  );
}

