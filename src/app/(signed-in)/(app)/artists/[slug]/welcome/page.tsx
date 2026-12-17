"use client";
import NextLink from "next/link";
import { AdminOnly } from "@/components/Guard";
import { OnboardingPage } from "@/components/welcome/Onboarding";
import { SetupRows } from "@/components/welcome/SetupRows";
import { useSetupStatus } from "@/components/welcome/useSetupStatus";
import { useArtist } from "@/lib/artist";
import { ROUTES, artistPath } from "@/lib/routes";

export default function WelcomePage() { return <AdminOnly><Ready /></AdminOnly>; }

/** Ready: the band exists. Everything below is optional and each row has a home in Settings. Reachable any time at /welcome. */
function Ready() {
  const artist = useArtist();
  const { status } = useSetupStatus();
  return (
    <OnboardingPage step="ready" label="Welcome" testid="welcome" title={`${artist.name} is ready`} sub="Three optional things to set up. Do them now or any time.">
      <SetupRows slug={artist.slug} done={status ?? {}} />
      <NextLink href={artistPath(artist.slug, ROUTES.calendar.path)} className="btn acc justify-self-center" data-testid="go-to-app">Go to Roadie</NextLink>
    </OnboardingPage>
  );
}
