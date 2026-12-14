/**
 * Audience filters: who an outreach email goes to.
 *
 * Rules (agreed 2026-12-01):
 *  - Different filters combine with AND; several values inside one filter combine with OR.
 *  - Hand-picked `include` students are added even if they don't match the filters.
 *  - Hand-picked `exclude` students are always removed (exclude wins over include).
 *  - Suppressed emails (unsubscribed / bounced) are always removed.
 *
 * Shared by the client builder and the server, so no server-only imports here.
 */

/** Sentinel value meaning "field is not set" in a multi-select (e.g. no university). */
export const NONE = "none";

export type EnrollmentFilter = "" | "none" | "enrolled" | "completed" | "not_completed";

export type AudienceFilter = {
  universityIds: string[];
  facultyIds: string[];
  departmentIds: string[];
  levels: string[];
  /** yyyy-mm-dd, inclusive. */
  joinedFrom: string;
  joinedTo: string;
  /** Last active more than N days ago (or never). 0 = off. */
  inactiveDays: number;
  /** Last active within the past N days. 0 = off. */
  activeWithinDays: number;
  minStreak: number;
  minXp: number;
  minCoins: number;
  enrollment: EnrollmentFilter;
  /** Enrolled in any of these courses. */
  courseIds: string[];
  include: string[];
  exclude: string[];
};

export const EMPTY_FILTER: AudienceFilter = {
  universityIds: [],
  facultyIds: [],
  departmentIds: [],
  levels: [],
  joinedFrom: "",
  joinedTo: "",
  inactiveDays: 0,
  activeWithinDays: 0,
  minStreak: 0,
  minXp: 0,
  minCoins: 0,
  enrollment: "",
  courseIds: [],
  include: [],
  exclude: [],
};

export const ENROLLMENT_LABELS: Record<Exclude<EnrollmentFilter, "">, string> = {
  none: "Not enrolled in any course",
  enrolled: "Enrolled in at least one course",
  completed: "Completed at least one course",
  not_completed: "Enrolled, nothing completed yet",
};

const ID = /^\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const ids = (v: unknown, allowNone = false) =>
  Array.isArray(v)
    ? [...new Set(v.map(String).filter((x) => ID.test(x) || (allowNone && x === NONE)))].slice(0, 500)
    : [];
const strings = (v: unknown) =>
  Array.isArray(v) ? [...new Set(v.map(String).map((s) => s.slice(0, 100)))].slice(0, 100) : [];
const date = (v: unknown) => (typeof v === "string" && DATE.test(v) ? v : "");
const count = (v: unknown, max = 1_000_000_000) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
};

/** Validates untrusted input (a form, a server action argument, a jsonb column) into a filter. */
export function parseFilter(raw: unknown): AudienceFilter {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const enrollment = (["none", "enrolled", "completed", "not_completed"] as const).find((e) => e === r.enrollment) ?? "";
  return {
    universityIds: ids(r.universityIds, true),
    facultyIds: ids(r.facultyIds, true),
    departmentIds: ids(r.departmentIds, true),
    levels: strings(r.levels),
    joinedFrom: date(r.joinedFrom),
    joinedTo: date(r.joinedTo),
    inactiveDays: count(r.inactiveDays, 3650),
    activeWithinDays: count(r.activeWithinDays, 3650),
    minStreak: count(r.minStreak),
    minXp: count(r.minXp),
    minCoins: count(r.minCoins),
    enrollment,
    courseIds: ids(r.courseIds),
    include: ids(r.include),
    exclude: ids(r.exclude),
  };
}

/** True when no attribute filter is set, i.e. the audience is "all students" (plus/minus hand-picks). */
export function hasNoFilters(f: AudienceFilter) {
  return (
    !f.universityIds.length &&
    !f.facultyIds.length &&
    !f.departmentIds.length &&
    !f.levels.length &&
    !f.joinedFrom &&
    !f.joinedTo &&
    !f.inactiveDays &&
    !f.activeWithinDays &&
    !f.minStreak &&
    !f.minXp &&
    !f.minCoins &&
    !f.enrollment &&
    !f.courseIds.length
  );
}

/**
 * Builds the SQL condition selecting the audience from `students s`.
 * Returns parameterised SQL; values start at `$${firstParam}`.
 * `lastActive` is the SQL expression for a student's most recent activity.
 */
export function audienceWhere(f: AudienceFilter, lastActive: string, firstParam = 1) {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${firstParam + params.length - 1}`;
  };

  /** `col in (...)` with NONE meaning `col is null`. */
  const inOrNull = (col: string, values: string[]) => {
    const real = values.filter((v) => v !== NONE);
    const parts: string[] = [];
    if (real.length) parts.push(`${col} = any(${p(real)}::bigint[])`);
    if (values.includes(NONE)) parts.push(`${col} is null`);
    return `(${parts.join(" or ")})`;
  };

  const conds: string[] = [];
  if (f.universityIds.length) conds.push(inOrNull("s.university_id", f.universityIds));
  if (f.facultyIds.length) conds.push(inOrNull("s.faculty_id", f.facultyIds));
  if (f.departmentIds.length) conds.push(inOrNull("s.department_id", f.departmentIds));
  if (f.levels.length) {
    const real = f.levels.filter((v) => v !== NONE);
    const parts: string[] = [];
    if (real.length) parts.push(`s.level = any(${p(real)}::text[])`);
    if (f.levels.includes(NONE)) parts.push(`nullif(trim(s.level), '') is null`);
    conds.push(`(${parts.join(" or ")})`);
  }
  // Timestamps in the app are GMT wall-clock `timestamp without time zone`.
  if (f.joinedFrom) conds.push(`s.created_at >= ${p(f.joinedFrom)}::date`);
  if (f.joinedTo) conds.push(`s.created_at < (${p(f.joinedTo)}::date + 1)`);
  if (f.inactiveDays) {
    conds.push(`coalesce(${lastActive}, 'epoch'::timestamp) < (now() at time zone 'UTC') - make_interval(days => ${p(f.inactiveDays)}::int)`);
  }
  if (f.activeWithinDays) {
    conds.push(`${lastActive} >= (now() at time zone 'UTC') - make_interval(days => ${p(f.activeWithinDays)}::int)`);
  }
  if (f.minStreak) conds.push(`coalesce(s.streak_days, 0) >= ${p(f.minStreak)}::int`);
  if (f.minXp) conds.push(`coalesce(s.xp_total, 0) >= ${p(f.minXp)}::int`);
  if (f.minCoins) conds.push(`coalesce(s.coins_available, 0) + coalesce(s.coins_reserved, 0) >= ${p(f.minCoins)}::bigint`);

  const enrolled = `exists (select 1 from student_course_progress e where e.student_id = s.id)`;
  const completed = `exists (select 1 from student_course_progress e where e.student_id = s.id and e.completed_at is not null)`;
  if (f.enrollment === "none") conds.push(`not ${enrolled}`);
  if (f.enrollment === "enrolled") conds.push(enrolled);
  if (f.enrollment === "completed") conds.push(completed);
  if (f.enrollment === "not_completed") conds.push(`${enrolled} and not ${completed}`);
  if (f.courseIds.length) {
    conds.push(`exists (select 1 from student_course_progress e where e.student_id = s.id and e.course_id = any(${p(f.courseIds)}::bigint[]))`);
  }

  const matches = conds.length ? conds.join(" and ") : "true";
  const included = f.include.length ? ` or s.id = any(${p(f.include)}::bigint[])` : "";
  const excluded = f.exclude.length ? ` and not (s.id = any(${p(f.exclude)}::bigint[]))` : "";

  return {
    sql: `s.deleted_at is null and nullif(trim(s.email::text), '') is not null and ((${matches})${included})${excluded}`,
    params,
  };
}
