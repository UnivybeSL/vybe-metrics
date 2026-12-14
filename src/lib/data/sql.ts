import "server-only";
import { neon } from "@neondatabase/serverless";
import { COMPLETION_MIN_ENROLLMENT_AGE_DAYS, LEONES_PER_VYBECOIN, PAGE_SIZE, STALLED_AFTER_DAYS } from "../config";
import { toLeones } from "../format";
import { bucketLabel, type DateRange } from "../range";
import type {
  CoinFlowPoint,
  CoursePackStats,
  CourseRow,
  CourseStudentSort,
  DataSource,
  EnrollmentStatus,
  Kpi,
  MoneyRow,
  Point,
  SortDir,
  UserSort,
} from "./types";

/*
 * Queries against Univybe's real Neon schema (Laravel app, inspected 2026-11-16).
 *
 *   students                     learners (the dashboard's "users"); coins_available/_reserved/_redeemed
 *   creation_users               staff: tutors, contributors, admins
 *   courses                      status 'draft' | 'published' …; is_paid, price, coin_reward
 *   student_course_progress      one row per enrollment; progress_percent, completed_at
 *   course_payments              Leones in (Monime) — counted as revenue once paid_at is set
 *   resource_access_purchases    Leones in (resource-access packs) — same rule
 *   course_pack_purchases        Leones in (Course Packs: N course unlocks for one price) — same rule.
 *                                unlocks_granted / _used / _expired; expired_at set when the period
 *                                closed; metadata.lapsed_before_activation = paid after it closed
 *   course_access_entitlements   one row per course a student gained paid access to; source
 *                                'pack_unlock' + course_pack_purchase_id = one Course Pack unlock spent
 *
 * A pack unlock is valued at (purchase amount ÷ unlocks_granted): that is how pack money is
 * allocated to courses, to unspent balances and to forfeited unlocks. Cash revenue still counts
 * the whole pack on paid_at.
 *   coin_transactions            vybecoin ledger; positive available_delta without exchange_id = earned
 *   coin_exchanges               students cashing coins out for Leones via mobile money (money OUT)
 *   coin_exchange_settings       current coin → Leone rate (latest row)
 *
 * Status strings in payment/exchange tables are not yet confirmed (tables were
 * empty when inspected), so success is judged by timestamps (paid_at /
 * processed_at) and rejection fields wherever possible.
 *
 * All timestamps are `timestamp without time zone` holding GMT, so range
 * bounds are converted with `at time zone 'UTC'` (S / E below).
 */

type Row = Record<string, unknown>;

function client() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return neon(url);
}

async function q<T extends Row = Row>(text: string, params: unknown[] = []) {
  return (await client().query(text, params)) as T[];
}

const num = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Range start / end as GMT wall-clock timestamps ($1 / $2). */
const S = `($1::timestamptz at time zone 'UTC')`;
const E = `($2::timestamptz at time zone 'UTC')`;

/** Every Leone that came in, from all three paid products. `accesses` = accesses or unlocks bought. */
const PAYMENTS = `(
  select id, student_id, course_id, amount, status, paid_at, created_at, 'course' as kind,
         null::int as accesses, null::text as label
    from course_payments
  union all
  select id, student_id, null::bigint, amount, status, paid_at, created_at, 'resource', accesses::int, null::text
    from resource_access_purchases
  union all
  select id, student_id, null::bigint, amount, status, paid_at, created_at, 'course_pack', unlocks_granted::int,
         pack_name::text
    from course_pack_purchases
)`;

/** Leone value of one unlock of pack purchase `p`. */
const UNLOCK_VALUE = `(p.amount / nullif(p.unlocks_granted, 0))`;

/** Pack unlocks spent (entitlement `a` joined to its pack purchase `p`). */
const PACK_UNLOCKS = `course_access_entitlements a
  join course_pack_purchases p on p.id = a.course_pack_purchase_id
  where a.source = 'pack_unlock'`;

/** Cash-outs that were actually paid to the student. */
const PAID_EXCHANGE = `x.processed_at is not null and x.rejection_reason is null
  and lower(x.status) not similar to '%(reject|fail|cancel|expire)%'`;
const PENDING_EXCHANGE = `x.processed_at is null and x.rejection_reason is null
  and lower(x.status) not similar to '%(reject|fail|cancel|expire)%'`;

/** Coins credited to a student that are not a returned/reversed cash-out. */
const EARNED = `t.available_delta > 0 and t.exchange_id is null`;

const STUDENT_NAME = `coalesce(nullif(trim(concat_ws(' ', s.firstname, s.lastname)), ''), s.email::text, '—')`;

/** Status of enrollment row `e` (see EnrollmentStatus). Timestamps are GMT wall-clock. */
const ENROLLMENT_STATUS = `case
  when e.completed_at is not null then 'completed'
  when coalesce(e.progress_percent, 0) <= 0 then 'not_started'
  when coalesce(e.last_accessed_at, e.updated_at, e.created_at)
       < (now() at time zone 'UTC') - interval '${STALLED_AFTER_DAYS} days' then 'stalled'
  else 'in_progress' end`;

const STATUSES: EnrollmentStatus[] = ["completed", "in_progress", "stalled", "not_started"];
const asStatus = (v: unknown): EnrollmentStatus =>
  STATUSES.includes(v as EnrollmentStatus) ? (v as EnrollmentStatus) : "in_progress";

/** A student's most recent sign of life: login, daily activity or opening a course. */
const STUDENT_LAST_ACTIVE = `greatest(s.last_login_at, s.last_activity_date::timestamp,
  (select max(e.last_accessed_at) from student_course_progress e where e.student_id = s.id))`;

/** Matches name, email, phone or student ID against ILIKE pattern `p`. */
const STUDENT_SEARCH = (p: string) =>
  `(${p}::text is null or s.email::text ilike ${p} or concat_ws(' ', s.firstname, s.lastname) ilike ${p}
    or s.phone::text ilike ${p} or s.student_id::text ilike ${p})`;

/** ILIKE pattern for user input, with wildcards escaped. */
const likePattern = (search?: string) => (search ? `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null);

const direction = (dir: SortDir) => (dir === "asc" ? "asc" : "desc");

// Sort keys come from the URL, so only these whitelisted columns reach the SQL.
const USER_SORT: Record<UserSort, string> = {
  joined: "created_at",
  name: "lower(name)",
  enrolled: "enrollments",
  completed: "completed",
  active: "last_active",
};

const COURSE_STUDENT_SORT: Record<CourseStudentSort, string> = {
  enrolled: "created_at",
  name: "lower(name)",
  progress: "progress_percent",
  active: "last_accessed_at",
  completed: "completed_at",
};

function bounds(range: DateRange, prev = false) {
  return prev
    ? [range.prevStart.toISOString(), range.prevEnd.toISOString()]
    : [range.start.toISOString(), range.end.toISOString()];
}

/** Scalar aggregate `v` for the current and previous period. */
async function kpi(sqlText: string, range: DateRange): Promise<Kpi> {
  const [cur, prev] = await Promise.all([
    q<{ v: unknown }>(sqlText, bounds(range)),
    q<{ v: unknown }>(sqlText, bounds(range, true)),
  ]);
  return { value: num(cur[0]?.v), previous: num(prev[0]?.v) };
}

const leoneKpi = async (sqlText: string, range: DateRange): Promise<Kpi> => {
  const k = await kpi(sqlText, range);
  return { value: toLeones(k.value), previous: toLeones(k.previous) };
};

/**
 * Zero-filled time series. `inner` must select `bucket, value`, bucketing with
 * `date_trunc($3, <col>)` and filtering `<col> >= S and <col> < E`.
 */
async function series(inner: string, range: DateRange, extra: unknown[] = []): Promise<Point[]> {
  const rows = await q<{ bucket: string | Date; value: unknown }>(
    `with b as (
       select generate_series(date_trunc($3, ${S}), ${E}, ('1 ' || $3)::interval) as bucket
     ), d as (${inner})
     select b.bucket, coalesce(d.value, 0)::float8 as value
     from b left join d using (bucket) order by b.bucket`,
    [...bounds(range), range.bucket, ...extra],
  );
  return rows.map((r) => ({ label: bucketLabel(new Date(r.bucket), range.bucket), value: num(r.value) }));
}

const revenueSeries = async (range: DateRange) =>
  (
    await series(
      `select date_trunc($3, p.paid_at) as bucket, sum(p.amount) as value
       from ${PAYMENTS} p where p.paid_at >= ${S} and p.paid_at < ${E} group by 1`,
      range,
    )
  ).map((p) => ({ ...p, value: toLeones(p.value) }));

const signupSeries = (range: DateRange) =>
  series(
    `select date_trunc($3, created_at) as bucket, count(*) as value from students
     where deleted_at is null and created_at >= ${S} and created_at < ${E} group by 1`,
    range,
  );

async function coinFlow(range: DateRange): Promise<CoinFlowPoint[]> {
  const [earned, cashed] = await Promise.all([
    series(
      `select date_trunc($3, t.created_at) as bucket, sum(t.available_delta) as value
       from coin_transactions t where ${EARNED} and t.created_at >= ${S} and t.created_at < ${E} group by 1`,
      range,
    ),
    series(
      `select date_trunc($3, x.processed_at) as bucket, sum(x.coins) as value
       from coin_exchanges x where ${PAID_EXCHANGE} and x.processed_at >= ${S} and x.processed_at < ${E} group by 1`,
      range,
    ),
  ]);
  return earned.map((e, i) => ({ label: e.label, earned: e.value, cashedOut: cashed[i]?.value ?? 0 }));
}

const REVENUE_KPI = `select sum(p.amount) as v from ${PAYMENTS} p where p.paid_at >= ${S} and p.paid_at < ${E}`;
const NEW_STUDENTS_KPI = `select count(*) as v from students where deleted_at is null and created_at >= ${S} and created_at < ${E}`;
const COINS_EARNED_KPI = `select sum(t.available_delta) as v from coin_transactions t where ${EARNED} and t.created_at >= ${S} and t.created_at < ${E}`;

/** Cumulative completion rate as of period end, over enrollments old enough to judge. */
const COMPLETION_RATE_KPI = `
  select count(*) filter (where completed_at is not null and completed_at < ${E})::float8 / nullif(count(*), 0) as v
  from student_course_progress
  where created_at < ${E} - interval '${COMPLETION_MIN_ENROLLMENT_AGE_DAYS} days'
    and $1::timestamptz is not null`;

async function courseRows(range: DateRange, opts: { limit?: number; id?: string } = {}): Promise<CourseRow[]> {
  const rows = await q(
    `select c.id::text, c.title, c.status, c.is_paid,
       (select count(*) from student_course_progress e where e.course_id = c.id
          and e.created_at >= ${S} and e.created_at < ${E}) as enrollments,
       (select count(*) from student_course_progress e where e.course_id = c.id
          and e.completed_at >= ${S} and e.completed_at < ${E}) as completions,
       (select count(*) filter (where e.completed_at is not null)::float8 / nullif(count(*), 0)
          from student_course_progress e where e.course_id = c.id) as completion_rate,
       (select coalesce(sum(p.amount), 0) from course_payments p where p.course_id = c.id
          and p.paid_at >= ${S} and p.paid_at < ${E}) as revenue,
       (select count(*) from ${PACK_UNLOCKS} and a.course_id = c.id
          and a.granted_at >= ${S} and a.granted_at < ${E}) as pack_unlocks,
       (select coalesce(sum(${UNLOCK_VALUE}), 0) from ${PACK_UNLOCKS} and a.course_id = c.id
          and a.granted_at >= ${S} and a.granted_at < ${E}) as pack_revenue,
       (select coalesce(sum(t.available_delta), 0) from coin_transactions t where t.course_id = c.id
          and ${EARNED} and t.created_at >= ${S} and t.created_at < ${E}) as coins_awarded
     from courses c
     where c.deleted_at is null ${opts.id ? "and c.id::text = $3" : ""}
     order by enrollments desc, (c.status = 'published') desc, c.title
     ${opts.limit ? `limit ${Number(opts.limit)}` : ""}`,
    opts.id ? [...bounds(range), opts.id] : bounds(range),
  );
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    status: String(r.status),
    isPaid: Boolean(r.is_paid),
    enrollments: num(r.enrollments),
    completions: num(r.completions),
    completionRate: num(r.completion_rate),
    revenue: toLeones(num(r.revenue)),
    packUnlocks: num(r.pack_unlocks),
    packRevenue: toLeones(num(r.pack_revenue)),
    coinsAwarded: num(r.coins_awarded),
  }));
}

const LAPSED_PACK = `coalesce((p.metadata->>'lapsed_before_activation')::boolean, false)`;

async function coursePackStats(range: DateRange): Promise<CoursePackStats> {
  const [packsSold, unlocksSpent, unlocksSpentValue, unlocksForfeited, forfeitedValue, promoDiscounts, now, lapsedRows] =
    await Promise.all([
      kpi(`select count(*) as v from course_pack_purchases p where p.paid_at >= ${S} and p.paid_at < ${E}`, range),
      kpi(`select count(*) as v from ${PACK_UNLOCKS} and a.granted_at >= ${S} and a.granted_at < ${E}`, range),
      leoneKpi(`select sum(${UNLOCK_VALUE}) as v from ${PACK_UNLOCKS} and a.granted_at >= ${S} and a.granted_at < ${E}`, range),
      kpi(`select sum(p.unlocks_expired) as v from course_pack_purchases p
           where p.expired_at >= ${S} and p.expired_at < ${E}`, range),
      leoneKpi(`select sum(${UNLOCK_VALUE} * p.unlocks_expired) as v from course_pack_purchases p
           where p.expired_at >= ${S} and p.expired_at < ${E}`, range),
      leoneKpi(`select sum(p.standard_price - p.amount) as v from course_pack_purchases p
           where p.promo_applied and p.paid_at >= ${S} and p.paid_at < ${E}`, range),
      q(`select
           coalesce(sum(p.unlocks_granted - p.unlocks_used - p.unlocks_expired), 0) as unspent_unlocks,
           coalesce(sum(${UNLOCK_VALUE} * (p.unlocks_granted - p.unlocks_used - p.unlocks_expired)), 0) as unspent_value
         from course_pack_purchases p
         where p.paid_at is not null and p.expired_at is null`),
      q(`select p.id::text, ${STUDENT_NAME} as user_name, p.pack_name, p.unlocks_granted, p.amount, p.paid_at
         from course_pack_purchases p left join students s on s.id = p.student_id
         where p.paid_at is not null and ${LAPSED_PACK}
         order by p.paid_at desc`),
    ]);
  return {
    packsSold,
    unlocksSpent,
    unlocksSpentValue,
    unlocksForfeited,
    forfeitedValue,
    promoDiscounts,
    unspentUnlocks: num(now[0]?.unspent_unlocks),
    unspentValue: toLeones(num(now[0]?.unspent_value)),
    lapsed: {
      count: lapsedRows.length,
      leones: toLeones(lapsedRows.reduce((sum, r) => sum + num(r.amount), 0)),
    },
    lapsedPacks: lapsedRows.slice(0, 25).map(
      (r): MoneyRow => ({
        id: String(r.id),
        userName: String(r.user_name),
        description: `${String(r.pack_name)} (${num(r.unlocks_granted)} unlocks)`,
        amount: toLeones(num(r.amount)),
        status: "lapsed",
        createdAt: iso(r.paid_at) ?? "",
      }),
    ),
  };
}

function paymentDescription(p: Row) {
  if (p.kind === "course") return `Course: ${p.course_title ?? "—"}`;
  if (p.kind === "course_pack") return `Course pack: ${p.label ?? "—"}${p.accesses ? ` (${p.accesses} unlocks)` : ""}`;
  return `Resource access pack${p.accesses ? ` (${p.accesses})` : ""}`;
}

function paymentStatus(status: unknown, paidAt: unknown) {
  return paidAt ? "paid" : String(status ?? "unknown");
}

export const sqlSource: DataSource = {
  isDemo: false,

  async getOverview(range) {
    const [revenue, newUsers, coinsEarned, completionRate, rev, signups, flow, topCourses] = await Promise.all([
      leoneKpi(REVENUE_KPI, range),
      kpi(NEW_STUDENTS_KPI, range),
      kpi(COINS_EARNED_KPI, range),
      kpi(COMPLETION_RATE_KPI, range),
      revenueSeries(range),
      signupSeries(range),
      coinFlow(range),
      courseRows(range, { limit: 5 }),
    ]);
    return { revenue, newUsers, coinsEarned, completionRate, revenueSeries: rev, signupSeries: signups, coinFlow: flow, topCourses };
  },

  async getUsers(range, query) {
    // Course and status filters apply to the SAME enrollment, so
    // "course X + stalled" means stalled in course X.
    const params: unknown[] = [likePattern(query.search)];
    const where = ["s.deleted_at is null", STUDENT_SEARCH("$1")];
    if (query.courseId || query.status) {
      const conds = ["e.student_id = s.id"];
      if (query.courseId && /^\d+$/.test(query.courseId)) {
        params.push(query.courseId);
        conds.push(`e.course_id = $${params.length}::bigint`);
      }
      if (query.status && query.status !== "none") {
        params.push(query.status);
        conds.push(`(${ENROLLMENT_STATUS}) = $${params.length}`);
      }
      where.push(
        `${query.status === "none" ? "not " : ""}exists (select 1 from student_course_progress e where ${conds.join(" and ")})`,
      );
    }
    const offset = (Math.max(1, query.page) - 1) * PAGE_SIZE;

    const [counts, newUsers, activeUsers, signups, users, courseOptions] = await Promise.all([
      q(`select (select count(*) from students where deleted_at is null) as students,
                (select count(*) from creation_users where deleted_at is null) as staff`),
      kpi(NEW_STUDENTS_KPI, range),
      // "Active" = did something: opened a course, earned XP, or (fallback) logged in.
      kpi(
        `select count(distinct sid) as v from (
           select student_id as sid, last_accessed_at as t from student_course_progress
           union all select student_id, created_at from xp_logs
           union all select id, last_login_at from students where deleted_at is null
           union all select id, last_activity_date::timestamp from students where deleted_at is null
         ) a where t >= ${S} and t < ${E}`,
        range,
      ),
      signupSeries(range),
      q(
        `select * from (
           select s.id::text, ${STUDENT_NAME} as name, s.email::text as email, s.created_at,
             ${STUDENT_LAST_ACTIVE} as last_active,
             s.coins_available + s.coins_reserved as coin_balance,
             (select count(*) from student_course_progress e where e.student_id = s.id) as enrollments,
             (select count(*) from student_course_progress e
               where e.student_id = s.id and e.completed_at is not null) as completed,
             count(*) over () as matching
           from students s
           where ${where.join(" and ")}
         ) u
         order by ${USER_SORT[query.sort] ?? USER_SORT.joined} ${direction(query.dir)} nulls last, created_at desc
         limit ${PAGE_SIZE} offset ${offset}`,
        params,
      ),
      q(`select id::text, title from courses where deleted_at is null order by title`),
    ]);
    return {
      totalUsers: num(counts[0]?.students),
      staffCount: num(counts[0]?.staff),
      newUsers,
      activeUsers,
      signupSeries: signups,
      matching: users.length ? num(users[0].matching) : 0,
      courseOptions: courseOptions.map((c) => ({ id: String(c.id), title: String(c.title) })),
      users: users.map((u) => ({
        id: String(u.id),
        name: String(u.name),
        email: String(u.email ?? ""),
        joinedAt: iso(u.created_at) ?? "",
        lastActiveAt: iso(u.last_active),
        coinBalance: num(u.coin_balance),
        enrollments: num(u.enrollments),
        completed: num(u.completed),
      })),
    };
  },

  async getStudent(id) {
    if (!/^\d+$/.test(id)) return null;
    const [students, enrollments, badges, coins] = await Promise.all([
      q(
        `select s.id::text, ${STUDENT_NAME} as name, s.email::text as email, s.phone::text as phone,
           s.student_id::text as student_number, s.level::text as level, s.status::text as status,
           un.name::text as university, f.name::text as faculty, d.name::text as department,
           s.created_at, ${STUDENT_LAST_ACTIVE} as last_active,
           s.xp_total, s.streak_days, s.coins_available, s.coins_reserved
         from students s
         left join universities un on un.id = s.university_id
         left join faculties f on f.id = s.faculty_id
         left join departments d on d.id = s.department_id
         where s.id = $1::bigint and s.deleted_at is null`,
        [id],
      ),
      q(
        `select e.course_id::text, c.title, ${ENROLLMENT_STATUS} as status, e.progress_percent,
           e.lessons_completed, e.quizzes_passed, e.quizzes_completed,
           e.created_at, e.last_accessed_at, e.completed_at,
           (select coalesce(sum(p.amount), 0) from course_payments p
             where p.student_id = e.student_id and p.course_id = e.course_id and p.paid_at is not null) as paid,
           (select coalesce(sum(${UNLOCK_VALUE}), 0) from ${PACK_UNLOCKS}
             and a.student_id = e.student_id and a.course_id = e.course_id) as pack_value,
           (select coalesce(sum(t.available_delta), 0) from coin_transactions t
             where t.student_id = e.student_id and t.course_id = e.course_id and ${EARNED}) as coins
         from student_course_progress e
         join courses c on c.id = e.course_id
         where e.student_id = $1::bigint
         order by (e.completed_at is null) desc, coalesce(e.last_accessed_at, e.created_at) desc`,
        [id],
      ),
      q(
        `select coalesce(b.display_name, b.name::text) as name, sb.earned_at, c.title as course_title
         from student_badges sb
         join badges b on b.id = sb.badge_id
         left join courses c on c.id = sb.earned_for_course_id
         where sb.student_id = $1::bigint
         order by sb.earned_at desc`,
        [id],
      ),
      q(
        `select t.id::text, t.type, t.description, t.available_delta, t.created_at, c.title as course_title
         from coin_transactions t left join courses c on c.id = t.course_id
         where t.student_id = $1::bigint
         order by t.created_at desc limit 20`,
        [id],
      ),
    ]);
    const s = students[0];
    if (!s) return null;
    const text = (v: unknown) => (v == null || String(v).trim() === "" ? null : String(v));
    return {
      id: String(s.id),
      name: String(s.name),
      email: String(s.email ?? ""),
      phone: text(s.phone),
      studentNumber: text(s.student_number),
      university: text(s.university),
      faculty: text(s.faculty),
      department: text(s.department),
      level: text(s.level),
      accountStatus: text(s.status),
      joinedAt: iso(s.created_at) ?? "",
      lastActiveAt: iso(s.last_active),
      xp: num(s.xp_total),
      streakDays: num(s.streak_days),
      coinsAvailable: num(s.coins_available),
      coinsReserved: num(s.coins_reserved),
      enrollments: enrollments.map((e) => ({
        courseId: String(e.course_id),
        courseTitle: String(e.title),
        status: asStatus(e.status),
        progress: num(e.progress_percent) / 100,
        lessonsCompleted: num(e.lessons_completed),
        quizzesPassed: num(e.quizzes_passed),
        quizzesTaken: num(e.quizzes_completed),
        amountPaid: toLeones(num(e.paid)),
        packValue: toLeones(num(e.pack_value)),
        coinsEarned: num(e.coins),
        enrolledAt: iso(e.created_at) ?? "",
        lastActiveAt: iso(e.last_accessed_at),
        completedAt: iso(e.completed_at),
      })),
      badges: badges.map((b) => ({
        name: String(b.name),
        earnedAt: iso(b.earned_at) ?? "",
        courseTitle: text(b.course_title),
      })),
      coinActivity: coins.map((t) => ({
        id: String(t.id),
        description:
          text(t.description) ??
          ([text(t.type)?.replace(/_/g, " "), text(t.course_title)].filter(Boolean).join(" · ") || "Vybecoin activity"),
        delta: num(t.available_delta),
        createdAt: iso(t.created_at) ?? "",
      })),
    };
  },

  async getCourseStudents(courseId, query) {
    if (!/^\d+$/.test(courseId)) return { rows: [], matching: 0 };
    const params: unknown[] = [courseId, likePattern(query.search)];
    let statusCond = "";
    if (query.status) {
      params.push(query.status);
      statusCond = `and (${ENROLLMENT_STATUS}) = $3`;
    }
    const offset = (Math.max(1, query.page) - 1) * PAGE_SIZE;
    const rows = await q(
      `select * from (
         select s.id::text as student_id, ${STUDENT_NAME} as name, s.email::text as email,
           ${ENROLLMENT_STATUS} as status, e.progress_percent, e.lessons_completed, e.quizzes_passed,
           e.quizzes_completed, e.created_at, e.last_accessed_at, e.completed_at,
           count(*) over () as matching
         from student_course_progress e
         join students s on s.id = e.student_id and s.deleted_at is null
         where e.course_id = $1::bigint and ${STUDENT_SEARCH("$2")} ${statusCond}
       ) r
       order by ${COURSE_STUDENT_SORT[query.sort] ?? COURSE_STUDENT_SORT.enrolled} ${direction(query.dir)} nulls last,
         created_at desc
       limit ${PAGE_SIZE} offset ${offset}`,
      params,
    );
    return {
      matching: rows.length ? num(rows[0].matching) : 0,
      rows: rows.map((r) => ({
        studentId: String(r.student_id),
        name: String(r.name),
        email: String(r.email ?? ""),
        status: asStatus(r.status),
        progress: num(r.progress_percent) / 100,
        lessonsCompleted: num(r.lessons_completed),
        quizzesPassed: num(r.quizzes_passed),
        quizzesTaken: num(r.quizzes_completed),
        enrolledAt: iso(r.created_at) ?? "",
        lastActiveAt: iso(r.last_accessed_at),
        completedAt: iso(r.completed_at),
      })),
    };
  },

  async getRevenue(range) {
    const PAYOUTS_KPI = `select sum(x.leone_amount) as v from coin_exchanges x
      where ${PAID_EXCHANGE} and x.processed_at >= ${S} and x.processed_at < ${E}`;
    const [revenue, courseRevenue, coursePackRevenue, resourceRevenue, coursePacks, payouts, coinsEarned, coinsCashedOut, misc, rev, flow, payments, cashOuts] =
      await Promise.all([
        leoneKpi(REVENUE_KPI, range),
        leoneKpi(`select sum(amount) as v from course_payments where paid_at >= ${S} and paid_at < ${E}`, range),
        leoneKpi(`select sum(amount) as v from course_pack_purchases where paid_at >= ${S} and paid_at < ${E}`, range),
        leoneKpi(`select sum(amount) as v from resource_access_purchases where paid_at >= ${S} and paid_at < ${E}`, range),
        coursePackStats(range),
        leoneKpi(PAYOUTS_KPI, range),
        kpi(COINS_EARNED_KPI, range),
        kpi(`select sum(x.coins) as v from coin_exchanges x where ${PAID_EXCHANGE} and x.processed_at >= ${S} and x.processed_at < ${E}`, range),
        q(
          `select
             (select coalesce(sum(coins_available + coins_reserved), 0) from students where deleted_at is null) as outstanding,
             (select count(*) from coin_exchanges x where ${PENDING_EXCHANGE}) as pending_count,
             (select coalesce(sum(leone_amount), 0) from coin_exchanges x where ${PENDING_EXCHANGE}) as pending_leones,
             (select rate_coins from coin_exchange_settings order by created_at desc, id desc limit 1) as rate_coins,
             (select rate_leones from coin_exchange_settings order by created_at desc, id desc limit 1) as rate_leones`,
        ),
        revenueSeries(range),
        coinFlow(range),
        q(
          `select p.kind || '-' || p.id as id, ${STUDENT_NAME} as user_name, p.kind, c.title as course_title,
             p.accesses, p.label, p.amount, p.status, p.paid_at, p.created_at
           from ${PAYMENTS} p
           left join students s on s.id = p.student_id
           left join courses c on c.id = p.course_id
           order by p.created_at desc nulls last limit 25`,
        ),
        q(
          `select x.id::text, ${STUDENT_NAME} as user_name, x.coins, x.leone_amount, x.payout_method, x.status, x.created_at
           from coin_exchanges x left join students s on s.id = x.student_id
           order by x.created_at desc nulls last limit 25`,
        ),
      ]);
    const m = misc[0] ?? {};
    const rate = m.rate_coins
      ? { coins: num(m.rate_coins), leones: num(m.rate_leones) }
      : { coins: 1 / LEONES_PER_VYBECOIN, leones: 1 };
    return {
      revenue,
      courseRevenue,
      coursePackRevenue,
      resourceRevenue,
      coursePacks,
      payouts,
      netRevenue: { value: revenue.value - payouts.value, previous: revenue.previous - payouts.previous },
      pendingPayouts: { count: num(m.pending_count), leones: num(m.pending_leones) },
      coinsEarned,
      coinsCashedOut,
      outstandingCoins: num(m.outstanding),
      rate,
      revenueSeries: rev,
      coinFlow: flow,
      recentPayments: payments.map(
        (p): MoneyRow => ({
          id: String(p.id),
          userName: String(p.user_name),
          description: paymentDescription(p),
          amount: toLeones(num(p.amount)),
          status: paymentStatus(p.status, p.paid_at),
          createdAt: iso(p.created_at) ?? "",
        }),
      ),
      recentCashOuts: cashOuts.map(
        (x): MoneyRow => ({
          id: String(x.id),
          userName: String(x.user_name),
          description: `${num(x.coins).toLocaleString("en-US")} VC → ${String(x.payout_method ?? "payout").replace(/_/g, " ")}`,
          amount: num(x.leone_amount),
          status: String(x.status),
          createdAt: iso(x.created_at) ?? "",
        }),
      ),
    };
  },

  async getCourses(range) {
    const [counts, enrollments, completions, completionRate, enrollSeries, courses] = await Promise.all([
      q(`select count(*) filter (where status = 'published') as published,
                count(*) filter (where status <> 'published') as other
         from courses where deleted_at is null`),
      kpi(`select count(*) as v from student_course_progress where created_at >= ${S} and created_at < ${E}`, range),
      kpi(`select count(*) as v from student_course_progress where completed_at >= ${S} and completed_at < ${E}`, range),
      kpi(COMPLETION_RATE_KPI, range),
      series(
        `select date_trunc($3, created_at) as bucket, count(*) as value from student_course_progress
         where created_at >= ${S} and created_at < ${E} group by 1`,
        range,
      ),
      courseRows(range),
    ]);
    return {
      publishedCourses: num(counts[0]?.published),
      draftCourses: num(counts[0]?.other),
      enrollments,
      completions,
      completionRate,
      enrollmentSeries: enrollSeries,
      courses,
    };
  },

  async getCourseDetail(id, range) {
    if (!/^\d+$/.test(id)) return null;
    const [rows, enrolls, completes] = await Promise.all([
      courseRows(range, { id }),
      series(
        `select date_trunc($3, created_at) as bucket, count(*) as value from student_course_progress
         where course_id = $4::bigint and created_at >= ${S} and created_at < ${E} group by 1`,
        range,
        [id],
      ),
      series(
        `select date_trunc($3, completed_at) as bucket, count(*) as value from student_course_progress
         where course_id = $4::bigint and completed_at >= ${S} and completed_at < ${E} group by 1`,
        range,
        [id],
      ),
    ]);
    if (!rows[0]) return null;
    return {
      course: rows[0],
      enrollmentSeries: enrolls,
      completionSeries: completes,
    };
  },
};
