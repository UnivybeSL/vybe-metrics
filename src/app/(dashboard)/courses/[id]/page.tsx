import { CheckCircle2, Coins, GraduationCap, UserPlus, Wallet } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AreaTrend, BarTrend } from "@/components/charts";
import { PageHeader } from "@/components/page-header";
import { ListFilters } from "@/components/list-filters";
import { EnrollmentStatusChip, Pagination, ProgressBar, SortHeader } from "@/components/table-controls";
import { DashboardSkeleton, DemoNotice, KpiCard, NeedsDatabase, Panel, SimpleTable } from "@/components/ui";
import { getDataSource } from "@/lib/data";
import { formatCoins, formatDate, formatLeones, formatNumber, formatPercent } from "@/lib/format";
import { STATUS_LABELS, parseCourseStudentsQuery } from "@/lib/list-query";
import { parseRange } from "@/lib/range";

export default function CourseDetailPage(props: PageProps<"/courses/[id]">) {
  return (
    <>
      <PageHeader title="Course detail" subtitle="Enrollment and completion for a single course." />
      <Suspense fallback={<DashboardSkeleton />}>
        <CourseContent {...props} />
      </Suspense>
    </>
  );
}

async function CourseContent({ params, searchParams }: PageProps<"/courses/[id]">) {
  // Must come first: it marks this render as request-time (see getDataSource).
  const db = await getDataSource();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const range = parseRange(sp.range);
  const query = parseCourseStudentsQuery(sp);
  const [d, students] = await Promise.all([
    db.getCourseDetail(id, range),
    db.isDemo ? null : db.getCourseStudents(id, query),
  ]);
  if (!d) notFound();
  const c = d.course;
  const sort = (label: string, key: string) => (
    <SortHeader label={label} sortKey={key} sort={query.sort} dir={query.dir} path={`/courses/${c.id}`} sp={sp} />
  );

  return (
    <>
      <DemoNotice show={db.isDemo} />
      <div className="flex items-center gap-2 text-sm">
        <Link href={`/courses?range=${range.key}`} className="text-muted hover:text-foreground">
          Courses
        </Link>
        <span className="text-muted">/</span>
        <h2 className="font-semibold">{c.title}</h2>
      </div>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard highlight title="Enrollments" icon={UserPlus} value={formatNumber(c.enrollments)} footnote={range.label} />
        <KpiCard title="Completions" icon={CheckCircle2} value={formatNumber(c.completions)} footnote={range.label} />
        <KpiCard title="Completion rate" icon={GraduationCap} value={formatPercent(c.completionRate)} footnote="All time" />
        <KpiCard
          title="Revenue"
          icon={Wallet}
          value={c.isPaid || c.packUnlocks ? formatLeones(c.revenue + c.packRevenue) : "Free"}
          footnote={
            c.packUnlocks
              ? `${formatLeones(c.revenue)} paid + ${formatLeones(c.packRevenue)} from ${formatNumber(c.packUnlocks)} pack ${c.packUnlocks === 1 ? "unlock" : "unlocks"}`
              : c.isPaid
                ? range.label
                : "Free course"
          }
        />
        <KpiCard title="Vybecoins awarded" icon={Coins} value={formatCoins(c.coinsAwarded)} footnote={range.label} />
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <Panel title="Enrollments" description={range.label}>
          <BarTrend data={d.enrollmentSeries} format="number" />
        </Panel>
        <Panel title="Completions" description={range.label}>
          <AreaTrend data={d.completionSeries} format="number" />
        </Panel>
      </section>

      <Panel
        title="Enrolled students"
        description={
          students
            ? `${formatNumber(students.matching)} ${query.search || query.status ? "matching" : "students"} · all time`
            : "All time"
        }
      >
        {db.isDemo || !students ? (
          <NeedsDatabase />
        ) : (
          <>
            <div className="mb-3">
              <ListFilters
                searchLabel="Search students…"
                search={query.search}
                keep={{ range: range.key, sort: typeof sp.sort === "string" ? sp.sort : undefined, dir: typeof sp.dir === "string" ? sp.dir : undefined }}
                selects={[
                  {
                    name: "status",
                    label: "Any status",
                    value: query.status,
                    options: (["completed", "in_progress", "stalled", "not_started"] as const).map((v) => ({ value: v, label: STATUS_LABELS[v] })),
                  },
                ]}
              />
            </div>
            <SimpleTable
              head={[
                sort("Student", "name"),
                "Status",
                sort("Progress", "progress"),
                "Lessons",
                "Quizzes passed",
                sort("Enrolled", "enrolled"),
                sort("Last active", "active"),
                sort("Completed", "completed"),
              ]}
              empty={students.rows.length === 0}
              emptyText={query.search || query.status ? "No students match these filters." : "No one has enrolled yet."}
            >
              {students.rows.map((e) => (
                <tr key={e.studentId}>
                  <td>
                    <Link href={`/users/${e.studentId}?range=${range.key}`} className="block font-medium hover:text-accent hover:underline">
                      {e.name}
                    </Link>
                    <span className="text-xs text-muted">{e.email}</span>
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
                  <td>{formatDate(e.enrolledAt)}</td>
                  <td>{e.lastActiveAt ? formatDate(e.lastActiveAt) : "—"}</td>
                  <td>{e.completedAt ? formatDate(e.completedAt) : "—"}</td>
                </tr>
              ))}
            </SimpleTable>
            <Pagination path={`/courses/${c.id}`} sp={sp} page={query.page} total={students.matching} />
          </>
        )}
      </Panel>
    </>
  );
}
