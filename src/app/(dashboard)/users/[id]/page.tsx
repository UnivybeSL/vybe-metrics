import { Award, BookOpen, CheckCircle2, Coins, Zap } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { EnrollmentStatusChip, ProgressBar } from "@/components/table-controls";
import { DashboardSkeleton, EmptyState, KpiCard, NeedsDatabase, Panel, SimpleTable } from "@/components/ui";
import { getDataSource } from "@/lib/data";
import { formatCoins, formatDate, formatLeones, formatNumber } from "@/lib/format";
import { parseRange } from "@/lib/range";

export default function StudentPage(props: PageProps<"/users/[id]">) {
  return (
    <>
      <PageHeader title="Student" subtitle="Every course this student has enrolled in, all time." />
      <Suspense fallback={<DashboardSkeleton />}>
        <StudentContent {...props} />
      </Suspense>
    </>
  );
}

async function StudentContent({ params, searchParams }: PageProps<"/users/[id]">) {
  // Must come first: it marks this render as request-time (see getDataSource).
  const db = await getDataSource();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  // The date range doesn't filter this page; it's only carried on links back.
  const range = parseRange(sp.range);
  const back = (
    <Link href={`/users?range=${range.key}`} className="text-muted hover:text-foreground">
      Users
    </Link>
  );

  if (db.isDemo) {
    return (
      <>
        <nav className="text-sm">{back}</nav>
        <NeedsDatabase />
      </>
    );
  }

  const s = await db.getStudent(id);
  if (!s) notFound();
  const completed = s.enrollments.filter((e) => e.status === "completed").length;
  const inProgress = s.enrollments.filter((e) => e.status === "in_progress" || e.status === "stalled").length;

  const details: [string, string | null][] = [
    ["Email", s.email || null],
    ["Phone", s.phone],
    ["Student ID", s.studentNumber],
    ["University", s.university],
    ["Faculty", s.faculty],
    ["Department", s.department],
    ["Level", s.level],
    ["Joined", formatDate(s.joinedAt)],
    ["Last active", s.lastActiveAt ? formatDate(s.lastActiveAt) : null],
  ];

  return (
    <>
      <div className="flex items-center gap-2 text-sm">
        {back}
        <span className="text-muted">/</span>
        <h2 className="font-semibold">{s.name}</h2>
        {s.accountStatus && s.accountStatus !== "active" && (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">{s.accountStatus}</span>
        )}
      </div>

      <Panel title={s.name}>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {details.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="truncate">
                {value ? (
                  label === "Email" ? (
                    <a href={`mailto:${value}`} className="hover:text-accent hover:underline">{value}</a>
                  ) : label === "Phone" ? (
                    <a href={`tel:${value.replace(/\s+/g, "")}`} className="hover:text-accent hover:underline">{value}</a>
                  ) : (
                    value
                  )
                ) : (
                  <span className="text-muted">—</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </Panel>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard highlight title="Enrolled" icon={BookOpen} value={formatNumber(s.enrollments.length)} footnote={`${formatNumber(inProgress)} in progress`} />
        <KpiCard title="Completed" icon={CheckCircle2} value={formatNumber(completed)} footnote="Courses finished" />
        <KpiCard title="XP" icon={Zap} value={formatNumber(s.xp)} footnote={`${formatNumber(s.streakDays)}-day streak`} />
        <KpiCard
          title="Vybecoin balance"
          icon={Coins}
          value={formatCoins(s.coinsAvailable + s.coinsReserved)}
          footnote={s.coinsReserved ? `${formatCoins(s.coinsReserved)} reserved for cash-out` : "Available to cash out"}
        />
      </section>

      <Panel title="Courses" description="All enrollments, unfinished first">
        <SimpleTable
          head={["Course", "Status", "Progress", "Lessons", "Quizzes passed", "Paid", "Coins earned", "Enrolled", "Last active", "Completed"]}
          empty={s.enrollments.length === 0}
          emptyText="This student hasn't enrolled in any courses yet."
        >
          {s.enrollments.map((e) => (
            <tr key={e.courseId}>
              <td>
                <Link href={`/courses/${e.courseId}?range=${range.key}`} className="font-medium hover:text-accent hover:underline">
                  {e.courseTitle}
                </Link>
              </td>
              <td>
                <EnrollmentStatusChip status={e.status} />
              </td>
              <td>
                <ProgressBar value={e.progress} />
              </td>
              <td>{formatNumber(e.lessonsCompleted)}</td>
              <td>
                {formatNumber(e.quizzesPassed)} / {formatNumber(e.quizzesTaken)}
              </td>
              <td>
                {e.amountPaid ? formatLeones(e.amountPaid) : null}
                {e.packValue ? (
                  <span className={e.amountPaid ? "block text-xs text-muted" : undefined}>
                    {e.amountPaid ? "+ " : ""}Pack unlock ({formatLeones(e.packValue)})
                  </span>
                ) : null}
                {!e.amountPaid && !e.packValue && <span className="text-muted">—</span>}
              </td>
              <td>{formatCoins(e.coinsEarned)}</td>
              <td>{formatDate(e.enrolledAt)}</td>
              <td>{e.lastActiveAt ? formatDate(e.lastActiveAt) : "—"}</td>
              <td>{e.completedAt ? formatDate(e.completedAt) : "—"}</td>
            </tr>
          ))}
        </SimpleTable>
      </Panel>

      <section className="grid gap-4 lg:grid-cols-2">
        <Panel title="Badges" description="Earned badges">
          {s.badges.length === 0 ? (
            <EmptyState>No badges earned yet.</EmptyState>
          ) : (
            <ul className="flex flex-col divide-y divide-separator text-sm">
              {s.badges.map((b, i) => (
                <li key={i} className="flex items-center gap-3 py-2.5">
                  <span className="flex size-8 items-center justify-center rounded-full bg-default">
                    <Award size={16} />
                  </span>
                  <span className="flex-1">
                    <span className="block font-medium">{b.name}</span>
                    {b.courseTitle && <span className="text-xs text-muted">{b.courseTitle}</span>}
                  </span>
                  <span className="text-xs text-muted">{formatDate(b.earnedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Vybecoin activity" description="Latest 20 changes">
          <SimpleTable head={["Activity", "Change", "Date"]} empty={s.coinActivity.length === 0} emptyText="No vybecoin activity yet.">
            {s.coinActivity.map((t) => (
              <tr key={t.id}>
                <td>{t.description}</td>
                <td className={t.delta > 0 ? "text-success" : t.delta < 0 ? "text-danger" : ""}>
                  {t.delta > 0 ? "+" : ""}
                  {formatCoins(t.delta)}
                </td>
                <td>{formatDate(t.createdAt)}</td>
              </tr>
            ))}
          </SimpleTable>
        </Panel>
      </section>
    </>
  );
}
