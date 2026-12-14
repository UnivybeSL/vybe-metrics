import { Trash2 } from "lucide-react";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { DashboardSkeleton, NeedsDatabase } from "@/components/ui";
import { getAudience, getAudienceOptions, getStudentRefs, hasAppDb, previewAudience, requireSession } from "@/lib/outreach/data";
import { deleteAudienceAction } from "../../actions";
import { AudienceBuilder } from "../../audience-builder";
import { BackLink } from "../../back-link";

export default function AudiencePage({ params, searchParams }: PageProps<"/outreach/audiences/[id]">) {
  return (
    <>
      <BackLink />
      <Suspense fallback={<DashboardSkeleton />}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Content({
  params,
  searchParams,
}: {
  params: PageProps<"/outreach/audiences/[id]">["params"];
  searchParams: PageProps<"/outreach/audiences/[id]">["searchParams"];
}) {
  await requireSession();
  if (!hasAppDb()) return <NeedsDatabase />;
  const { id } = await params;
  const sp = await searchParams;
  const audience = await getAudience(id);
  if (!audience) notFound();

  const [options, preview, refs] = await Promise.all([
    getAudienceOptions(),
    previewAudience(audience.filter),
    getStudentRefs([...audience.filter.include, ...audience.filter.exclude]),
  ]);

  return (
    <>
      <PageHeader
        title={audience.name}
        subtitle={`Saved audience${audience.createdBy ? ` · created by ${audience.createdBy}` : ""}. Edit the filters and save to update it.`}
        showRange={false}
      />
      <AudienceBuilder
        key={audience.updatedAt}
        options={options}
        initial={audience.filter}
        initialRefs={refs}
        initialPreview={preview}
        audience={{ id: audience.id, name: audience.name }}
        canSave
        justSaved={sp.saved === "1"}
      />
      <form action={deleteAudienceAction} className="flex justify-end">
        <input type="hidden" name="id" value={audience.id} />
        <button type="submit" className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-danger hover:bg-danger/10">
          <Trash2 size={14} /> Delete this audience
        </button>
      </form>
    </>
  );
}
