"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogOut } from "lucide-react";

import { logoutTeacherAction } from "@/app/actions/auth.actions";
import { Button } from "@/components/ui/button";

export function LogoutButton() {
  const router = useRouter();
  const [isPending, setIsPending] = React.useState(false);

  async function handleLogout() {
    setIsPending(true);
    try {
      const result = await logoutTeacherAction();
      const target = result.success ? result.data.redirectTo : "/login";
      router.push(target);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleLogout}
      disabled={isPending}
    >
      {isPending ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Signing out...
        </>
      ) : (
        <>
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </>
      )}
    </Button>
  );
}

