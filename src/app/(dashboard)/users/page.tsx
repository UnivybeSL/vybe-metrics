import { Activity, GraduationCap, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { BarTrend } from "@/components/charts";
import { ListFilters } from "@/components/list-filters";
import { PageHeader } from "@/components/page-header";
import { Pagination, SortHeader } from "@/components/table-controls";
import { DashboardSkeleton, DemoNotice, KpiCard, Panel, SimpleTable } from "@/components/ui";
import { getDataSource } from "@/lib/data";
import { formatCoins, formatDate, formatNumber } from "@/lib/format";
import { STATUS_LABELS, parseUsersQuery } from "@/lib/list-query";
import { parseRange } from "@/lib/range";

export default function UsersPage({ searchParams }: PageProps<"/users">) {
  return (
    <>
      <PageHeader title="Users" subtitle="Student signups, activity and each student's courses." />
      <Suspense fallback={<DashboardSkeleton />}>
        <UsersContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function UsersContent({ searchParams }: { searchParams: PageProps<"/users">["searchParams"] }) {
  // Must come first: it marks this render as request-time (see getDataSource).
  const db = await getDataSource();
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const query = parseUsersQuery(sp);
  const data = await db.getUsers(range, query);
  const filtered = Boolean(query.search || query.courseId || query.status);
  const sort = (label: string, key: string) => (
    <SortHeader label={label} sortKey={key} sort={query.sort} dir={query.dir} path="/users" sp={sp} />
  );
  const courseTitle = data.courseOptions.find((c) => c.id === query.courseId)?.title;

  return (
    <>
      <DemoNotice show={db.isDemo} />
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard highlight title="Total students" icon={GraduationCap} value={formatNumber(data.totalUsers)} footnote="All time" />
        <KpiCard title="New students" icon={UserPlus} value={formatNumber(data.newUsers.value)} current={data.newUsers.value} previous={data.newUsers.previous} />
        <KpiCard title="Active students" icon={Activity} value={formatNumber(data.activeUsers.value)} current={data.activeUsers.value} previous={data.activeUsers.previous} />
        <KpiCard title="Staff" icon={Users} value={formatNumber(data.staffCount)} footnote="Tutors, contributors & admins" />
      </section>

      <Panel title="Signups" description={range.label}>
        <BarTrend data={data.signupSeries} format="number" />
      </Panel>

      <Panel
        title="Students"
        description={
          filtered
            ? `${formatNumber(data.matching)} matching${query.status ? ` · ${STATUS_LABELS[query.status]}` : ""}${courseTitle ? ` · ${courseTitle}` : ""}`
            : `${formatNumber(data.matching)} students · all time`
        }
      >
        <div className="mb-3">
          <ListFilters
            searchLabel="Search name, email, phone or student ID…"
            search={query.search}
            keep={{ range: range.key, sort: typeof sp.sort === "string" ? sp.sort : undefined, dir: typeof sp.dir === "string" ? sp.dir : undefined }}
            // Course/status filters need real enrollment data, which demo mode doesn't have.
            selects={
              db.isDemo
                ? []
                : [
                    {
                      name: "course",
                      label: "All courses",
                      value: query.courseId,
                      options: data.courseOptions.map((c) => ({ value: c.id, label: c.title })),
                    },
                    {
                      name: "status",
                      label: "Any status",
                      value: query.status,
                      options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
                    },
                  ]
            }
          />
        </div>
        <SimpleTable
          head={[
            sort("Student", "name"),
            sort("Joined", "joined"),
            sort("Last active", "active"),
            "Vybecoins",
            sort("Enrolled", "enrolled"),
            sort("Completed", "completed"),
          ]}
          empty={data.users.length === 0}
          emptyText={filtered ? "No students match these filters." : "No students yet."}
        >
          {data.users.map((u) => (
            <tr key={u.id}>
              <td>
                <Link href={`/users/${u.id}?range=${range.key}`} className="block font-medium hover:text-accent hover:underline">
                  {u.name}
                </Link>
                <span className="text-xs text-muted">{u.email}</span>
              </td>
              <td>{formatDate(u.joinedAt)}</td>
              <td>{u.lastActiveAt ? formatDate(u.lastActiveAt) : "—"}</td>
              <td>{formatCoins(u.coinBalance)}</td>
              <td>{formatNumber(u.enrollments)}</td>
              <td>{formatNumber(u.completed)}</td>
            </tr>
          ))}
        </SimpleTable>
        <Pagination path="/users" sp={sp} page={query.page} total={data.matching} />
      </Panel>
    </>
  );
}
