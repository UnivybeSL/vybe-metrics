import "server-only";
import { neon } from "@neondatabase/serverless";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { SESSION_COOKIE } from "../config";
import { verifySessionToken } from "../session";
import { audienceWhere, parseFilter, type AudienceFilter } from "./audience";

/*
 * Outreach data access. Two connections:
 *   DATABASE_URL           read-only (dashboard_ro, read replica): students and app content
 *   OUTREACH_DATABASE_URL  read/write, `outreach` schema only (outreach_rw, primary)
 * See db/outreach.sql.
 */

type Row = Record<string, unknown>;

export const hasAppDb = () => Boolean(process.env.DATABASE_URL);
export const hasOutreachDb = () => Boolean(process.env.OUTREACH_DATABASE_URL);

async function app<T extends Row = Row>(text: string, params: unknown[] = []) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return (await neon(url).query(text, params)) as T[];
}

async function outreach<T extends Row = Row>(text: string, params: unknown[] = []) {
  const url = process.env.OUTREACH_DATABASE_URL;
  if (!url) throw new Error("OUTREACH_DATABASE_URL is not set. Run db/outreach.sql and add it to .env.local.");
  return (await neon(url).query(text, params)) as T[];
}

/** Every page and server action in Outreach calls this first (actions are reachable by direct POST). */
export async function requireSession() {
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!(await verifySessionToken(token))) redirect("/login");
}

const num = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Same definition as the Users page: login, daily activity or opening a course. */
const LAST_ACTIVE = `greatest(s.last_login_at, s.last_activity_date::timestamp,
  (select max(e.last_accessed_at) from student_course_progress e where e.student_id = s.id))`;
const NAME = `coalesce(nullif(trim(concat_ws(' ', s.firstname, s.lastname)), ''), s.email::text, '—')`;

/* ---------------- filter options ---------------- */

export type Option = { value: string; label: string; count: number; parent?: string };
export type AudienceOptions = {
  universities: Option[];
  faculties: Option[];
  departments: Option[];
  levels: Option[];
  courses: Option[];
  totalStudents: number;
};

export async function getAudienceOptions(): Promise<AudienceOptions> {
  const live = `from students s where s.deleted_at is null`;
  const [universities, faculties, departments, levels, courses, total] = await Promise.all([
    app(`select u.id::text as value, u.name as label, count(s.id) as count
           from universities u left join students s on s.university_id = u.id and s.deleted_at is null
          where u.deleted_at is null group by u.id, u.name order by count(s.id) desc, u.name`),
    app(`select f.id::text as value, f.name as label, f.university_id::text as parent, count(s.id) as count
           from faculties f left join students s on s.faculty_id = f.id and s.deleted_at is null
          where f.deleted_at is null group by f.id order by count(s.id) desc, f.name`),
    app(`select d.id::text as value, d.name as label, d.faculty_id::text as parent, count(s.id) as count
           from departments d left join students s on s.department_id = d.id and s.deleted_at is null
          where d.deleted_at is null group by d.id order by count(s.id) desc, d.name`),
    app(`select s.level as value, s.level as label, count(*) as count ${live}
           and nullif(trim(s.level), '') is not null group by s.level order by s.level`),
    app(`select c.id::text as value, c.title as label, count(e.student_id) as count
           from courses c left join student_course_progress e on e.course_id = c.id
          where c.deleted_at is null group by c.id order by count(e.student_id) desc, c.title`),
    app(`select count(*) as n,
                count(*) filter (where s.university_id is null) as no_uni,
                count(*) filter (where s.faculty_id is null) as no_fac,
                count(*) filter (where s.department_id is null) as no_dept,
                count(*) filter (where nullif(trim(s.level), '') is null) as no_level ${live}`),
  ]);
  const opt = (r: Row): Option => ({
    value: String(r.value),
    label: String(r.label ?? "—"),
    count: num(r.count),
    parent: r.parent == null ? undefined : String(r.parent),
  });
  const t = total[0] ?? {};
  const none = (n: unknown): Option[] => (num(n) ? [{ value: "none", label: "Not set", count: num(n) }] : []);
  return {
    universities: [...universities.map(opt), ...none(t.no_uni)],
    faculties: [...faculties.map(opt), ...none(t.no_fac)],
    departments: [...departments.map(opt), ...none(t.no_dept)],
    levels: [...levels.map(opt), ...none(t.no_level)],
    courses: courses.map(opt),
    totalStudents: num(t.n),
  };
}

/* ---------------- audience evaluation ---------------- */

async function suppressedEmails(): Promise<string[]> {
  if (!hasOutreachDb()) return [];
  const rows = await outreach<{ email: string }>(`select email from outreach.suppressions`);
  return rows.map((r) => r.email);
}

export type AudienceStudent = {
  id: string;
  name: string;
  email: string;
  university: string | null;
  department: string | null;
  level: string | null;
  lastActiveAt: string | null;
  suppressed: boolean;
};

export type AudiencePreview = {
  /** Students who will actually receive the email. */
  recipients: number;
  /** Matched, but removed because they unsubscribed or bounced. */
  suppressed: number;
  sample: AudienceStudent[];
  sampleLimit: number;
};

const SAMPLE_LIMIT = 100;

export async function previewAudience(filter: AudienceFilter): Promise<AudiencePreview> {
  const suppressed = await suppressedEmails();
  const where = audienceWhere(filter, LAST_ACTIVE, 2);
  const rows = await app(
    `select * from (
       select s.id::text, ${NAME} as name, s.email::text as email, u.name as university, d.name as department,
              nullif(trim(s.level), '') as level, ${LAST_ACTIVE} as last_active,
              lower(trim(s.email::text)) = any($1::text[]) as suppressed
         from students s
         left join universities u on u.id = s.university_id
         left join departments d on d.id = s.department_id
        where ${where.sql}
     ) a
     order by suppressed, name
     limit ${SAMPLE_LIMIT + 1}`,
    [suppressed, ...where.params],
  );
  const counts = await app(
    `select count(*) filter (where not (lower(trim(s.email::text)) = any($1::text[]))) as recipients,
            count(*) filter (where lower(trim(s.email::text)) = any($1::text[])) as suppressed
       from students s where ${where.sql}`,
    [suppressed, ...where.params],
  );
  return {
    recipients: num(counts[0]?.recipients),
    suppressed: num(counts[0]?.suppressed),
    sample: rows.slice(0, SAMPLE_LIMIT).map(toStudent),
    sampleLimit: SAMPLE_LIMIT,
  };
}

/** Everyone who will receive an email for this filter (used at send time). */
export async function resolveRecipients(filter: AudienceFilter) {
  const suppressed = await suppressedEmails();
  const where = audienceWhere(filter, LAST_ACTIVE, 2);
  return app(
    `select s.id::text as id, lower(trim(s.email::text)) as email, s.firstname, s.lastname,
            u.name as university, s.streak_days, s.xp_total
       from students s left join universities u on u.id = s.university_id
      where ${where.sql} and not (lower(trim(s.email::text)) = any($1::text[]))
      order by s.id`,
    [suppressed, ...where.params],
  );
}

function toStudent(r: Row): AudienceStudent {
  return {
    id: String(r.id),
    name: String(r.name),
    email: String(r.email ?? ""),
    university: r.university == null ? null : String(r.university),
    department: r.department == null ? null : String(r.department),
    level: r.level == null ? null : String(r.level),
    lastActiveAt: iso(r.last_active),
    suppressed: Boolean(r.suppressed),
  };
}

/* ---------------- hand-picking students ---------------- */

export type StudentRef = { id: string; name: string; email: string };

export async function searchStudents(query: string): Promise<StudentRef[]> {
  const q = query.trim().slice(0, 100);
  if (q.length < 2) return [];
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await app(
    `select s.id::text, ${NAME} as name, s.email::text as email from students s
      where s.deleted_at is null and (s.email::text ilike $1 or concat_ws(' ', s.firstname, s.lastname) ilike $1
            or s.phone::text ilike $1 or s.student_id::text ilike $1)
      order by name limit 10`,
    [pattern],
  );
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), email: String(r.email ?? "") }));
}

export async function getStudentRefs(ids: string[]): Promise<StudentRef[]> {
  const clean = ids.filter((id) => /^\d+$/.test(id));
  if (!clean.length) return [];
  const rows = await app(
    `select s.id::text, ${NAME} as name, s.email::text as email from students s where s.id = any($1::bigint[])`,
    [clean],
  );
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), email: String(r.email ?? "") }));
}

/* ---------------- saved audiences ---------------- */

export type SavedAudience = {
  id: string;
  name: string;
  filter: AudienceFilter;
  createdBy: string;
  updatedAt: string;
};

const toAudience = (r: Row): SavedAudience => ({
  id: String(r.id),
  name: String(r.name),
  filter: parseFilter(r.filter),
  createdBy: String(r.created_by ?? ""),
  updatedAt: iso(r.updated_at) ?? "",
});

export async function listAudiences(): Promise<SavedAudience[]> {
  if (!hasOutreachDb()) return [];
  const rows = await outreach(`select * from outreach.audiences order by updated_at desc`);
  return rows.map(toAudience);
}

export async function getAudience(id: string): Promise<SavedAudience | null> {
  if (!/^\d+$/.test(id) || !hasOutreachDb()) return null;
  const [row] = await outreach(`select * from outreach.audiences where id = $1`, [id]);
  return row ? toAudience(row) : null;
}

export async function saveAudience(input: { id?: string; name: string; filter: AudienceFilter; by: string }) {
  if (input.id) {
    const [row] = await outreach(
      `update outreach.audiences set name = $2, filter = $3, updated_at = now() where id = $1 returning id`,
      [input.id, input.name, JSON.stringify(input.filter)],
    );
    if (!row) throw new Error("That audience no longer exists.");
    return String(row.id);
  }
  const [row] = await outreach(
    `insert into outreach.audiences (name, filter, created_by) values ($1, $2, $3) returning id`,
    [input.name, JSON.stringify(input.filter), input.by],
  );
  return String(row.id);
}

export async function deleteAudience(id: string) {
  if (!/^\d+$/.test(id)) return;
  await outreach(`delete from outreach.audiences where id = $1`, [id]);
}
