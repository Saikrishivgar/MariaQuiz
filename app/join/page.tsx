import { StudentJoinForm } from "@/components/sessions/student-join-form";
import { extractPinFromJoinUrl } from "@/lib/qr/join-url";

export const dynamic = "force-dynamic";

interface JoinPageProps {
  readonly searchParams: Promise<{
    readonly pin?: string;
  }>;
}

export default async function JoinPage({ searchParams }: JoinPageProps) {
  const resolvedParams = await searchParams;
  const extractedPin = extractPinFromJoinUrl(resolvedParams.pin);

  return (
    <StudentJoinForm
      key={extractedPin ?? "manual"}
      defaultPin={extractedPin ?? ""}
      autoPopulatedFromUrl={Boolean(extractedPin)}
    />
  );
}
