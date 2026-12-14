import { Card } from "@heroui/react";
import { Mail, Plus, Users } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { DashboardSkeleton, EmptyState, NeedsDatabase, Panel } from "@/components/ui";
import { formatDate, formatNumber } from "@/lib/format";
import { hasNoFilters } from "@/lib/outreach/audience";
import { hasAppDb, hasOutreachDb, listAudiences, previewAudience, requireSession } from "@/lib/outreach/data";
import { OutreachSetupNotice } from "./setup-notice";

export default function OutreachPage() {
  return (
    <>
      <PageHeader title="Outreach" subtitle="Email students about what we're building and what to check out." showRange={false} />
      <Suspense fallback={<DashboardSkeleton />}>
        <OutreachContent />
      </Suspense>
    </>
  );
}

const newButton =
  "flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90";

async function OutreachContent() {
  await requireSession();
  if (!hasAppDb()) return <NeedsDatabase />;

  const audiences = await listAudiences();
  // Live recipient counts: saved audiences are re-evaluated, so these change as students join.
  const counts = await Promise.all(audiences.map((a) => previewAudience(a.filter).then((p) => p.recipients)));

  return (
    <>
      <OutreachSetupNotice outreachDb={hasOutreachDb()} />

      <Panel
        title="Audiences"
        description="Saved groups of students. Who's in them is re-checked every time you use them."
        action={
          <Link href="/outreach/audiences/new" className={newButton}>
            <Plus size={15} /> New audience
          </Link>
        }
      >
        {audiences.length === 0 ? (
          <EmptyState>
            No saved audiences yet. <Link href="/outreach/audiences/new" className="text-accent hover:underline">Build one</Link> by filtering
            students by university, department, level, activity and more.
          </EmptyState>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {audiences.map((a, i) => (
              <li key={a.id}>
                <Link href={`/outreach/audiences/${a.id}`} className="group block h-full rounded-3xl focus-visible:outline-2 focus-visible:outline-accent">
                  <Card className="h-full rounded-3xl transition-transform group-hover:-translate-y-0.5">
                    <Card.Header className="flex flex-row items-center gap-2">
                      <span className="flex size-8 items-center justify-center rounded-full bg-default">
                        <Users size={16} />
                      </span>
                      <Card.Title className="font-medium">{a.name}</Card.Title>
                    </Card.Header>
                    <Card.Content className="gap-1">
                      <p className="text-2xl font-semibold tabular-nums">
                        {formatNumber(counts[i])} <span className="text-sm font-normal text-muted">students now</span>
                      </p>
                      <p className="text-xs text-muted">
                        {hasNoFilters(a.filter) ? "All students" : "Filtered"}
                        {a.filter.include.length ? ` · +${a.filter.include.length} hand-picked` : ""}
                        {a.filter.exclude.length ? ` · −${a.filter.exclude.length} excluded` : ""}
                        {` · updated ${formatDate(a.updatedAt)}${a.createdBy ? ` · by ${a.createdBy}` : ""}`}
                      </p>
                    </Card.Content>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Campaigns" description="Write, preview, test and send emails through Brevo.">
        <div className="flex items-center gap-3 py-6 text-sm text-muted">
          <Mail size={18} />
          The campaign editor is the next part of the build. Audiences you save now will be ready to send to.
        </div>
      </Panel>
    </>
  );
}
