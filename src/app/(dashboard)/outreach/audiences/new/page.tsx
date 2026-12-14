import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { DashboardSkeleton, NeedsDatabase } from "@/components/ui";
import { EMPTY_FILTER } from "@/lib/outreach/audience";
import { getAudienceOptions, hasAppDb, hasOutreachDb, previewAudience, requireSession } from "@/lib/outreach/data";
import { AudienceBuilder } from "../../audience-builder";
import { BackLink } from "../../back-link";
import { OutreachSetupNotice } from "../../setup-notice";

export default function NewAudiencePage() {
  return (
    <>
      <BackLink />
      <PageHeader title="New audience" subtitle="Choose exactly which students get an email." showRange={false} />
      <Suspense fallback={<DashboardSkeleton />}>
        <Builder />
      </Suspense>
    </>
  );
}

async function Builder() {
  await requireSession();
  if (!hasAppDb()) return <NeedsDatabase />;
  const [options, preview] = await Promise.all([getAudienceOptions(), previewAudience(EMPTY_FILTER)]);
  return (
    <>
      <OutreachSetupNotice outreachDb={hasOutreachDb()} />
      <AudienceBuilder options={options} initial={EMPTY_FILTER} initialRefs={[]} initialPreview={preview} canSave={hasOutreachDb()} />
    </>
  );
}
