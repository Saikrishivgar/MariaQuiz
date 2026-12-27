"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Gamepad2, ShieldCheck, Sparkles, User } from "lucide-react";

import { joinSessionApi } from "@/lib/client/session-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface StudentJoinFormProps {
  readonly defaultPin?: string;
  readonly autoPopulatedFromUrl?: boolean;
}

export function StudentJoinForm({
  defaultPin = "",
  autoPopulatedFromUrl = false,
}: StudentJoinFormProps) {
  const router = useRouter();
  const [isPending, setIsPending] = useState(false);
  const submittingRef = useRef(false);

  const initialCleanPin = defaultPin.replace(/\D/g, "").slice(0, 6);
  const [gamePin, setGamePin] = useState(initialCleanPin);
  const [nickname, setNickname] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    setErrorMessage(null);

    const cleanPin = gamePin.replace(/\D/g, "").trim();
    const cleanNickname = nickname.trim();

    if (cleanPin.length !== 6) {
      setErrorMessage("Please enter a valid 6-digit Game PIN.");
      return;
    }

    if (cleanNickname.length < 2 || cleanNickname.length > 24) {
      setErrorMessage("Nickname must be between 2 and 24 characters.");
      return;
    }

    submittingRef.current = true;
    setIsPending(true);
    try {
      const result = await joinSessionApi({
        gamePin: cleanPin,
        nickname: cleanNickname,
      });

      if (!result.success) {
        setErrorMessage(result.error.message);
        submittingRef.current = false;
        setIsPending(false);
        return;
      }

      router.push(`/play/${result.data.sessionId}`);
    } catch {
      setErrorMessage("Unable to join session right now. Please try again.");
      submittingRef.current = false;
      setIsPending(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md py-6 sm:py-10">
      <Card className="border-indigo-200/90 bg-white shadow-sm">
        <CardHeader className="space-y-2 border-b border-slate-100 bg-gradient-to-br from-indigo-950 via-indigo-900 to-slate-900 text-center text-white rounded-t-xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/20 text-amber-300 ring-1 ring-amber-300/30">
            <Gamepad2 className="h-6 w-6" />
          </div>
          <div className="flex justify-center">
            <Badge variant="secondary" className="text-[11px]">
              Instant Student Access • No Account Needed
            </Badge>
          </div>
          <CardTitle className="text-2xl font-extrabold tracking-tight text-white">
            Join MariaQuiz Live
          </CardTitle>
          <CardDescription className="text-xs text-indigo-200">
            Enter the 6-digit Game PIN on your classroom screen and choose your
            nickname.
          </CardDescription>
        </CardHeader>

        <CardContent className="pt-6">
          <form onSubmit={handleSubmit} className="space-y-5">
            {autoPopulatedFromUrl && initialCleanPin.length === 6 ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-center text-xs font-medium text-emerald-900">
                Game PIN <span className="font-mono font-bold">{initialCleanPin}</span>{" "}
                detected from QR code — enter your nickname below to join!
              </div>
            ) : null}

            {errorMessage ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
              >
                {errorMessage}
              </div>
            ) : null}

            <div className="space-y-2">
              <Label
                htmlFor="student-game-pin"
                className="text-xs font-bold uppercase tracking-wider text-slate-700"
              >
                6-Digit Game PIN
              </Label>
              <Input
                id="student-game-pin"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="123456"
                value={gamePin}
                onChange={(e) =>
                  setGamePin(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                disabled={isPending}
                required
                className="h-14 text-center font-mono text-2xl font-black tracking-[0.35em] text-indigo-950"
              />
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="student-nickname"
                className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700"
              >
                <User className="h-3.5 w-3.5 text-indigo-900" />
                Your Nickname
              </Label>
              <Input
                id="student-nickname"
                type="text"
                maxLength={24}
                placeholder="e.g., Ada Lovelace"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                disabled={isPending}
                autoFocus={autoPopulatedFromUrl && initialCleanPin.length === 6}
                required
                className="h-12 text-base font-semibold"
              />
              <p className="text-[11px] text-slate-500">
                2–24 characters (letters, numbers, spaces, hyphens, or
                underscores).
              </p>
            </div>

            <Button
              type="submit"
              disabled={isPending || gamePin.length !== 6 || nickname.trim().length < 2}
              className="h-12 w-full gap-2 text-base font-bold"
            >
              {isPending ? (
                "Joining Session..."
              ) : (
                <>
                  Join Game Session
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>

            <div className="flex items-center justify-center gap-2 pt-2 text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>Protected by isolated participant session token</span>
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
