import type {
  CourseStudentSort,
  CourseStudentsQuery,
  EnrollmentStatus,
  SortDir,
  StatusFilter,
  UserSort,
  UsersQuery,
} from "./data/types";

/** Search params as Next.js hands them to a page. */
export type RawParams = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");

export const STATUS_LABELS: Record<StatusFilter, string> = {
  completed: "Completed",
  in_progress: "In progress",
  stalled: "Stalled",
  not_started: "Not started",
  none: "No enrollments",
};

const ENROLLMENT_STATUSES: EnrollmentStatus[] = ["completed", "in_progress", "stalled", "not_started"];

function pick<T extends string>(v: string, allowed: readonly T[]): T | undefined {
  return (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
}

const page = (sp: RawParams) => Math.max(1, Math.floor(Number(one(sp.page))) || 1);
const dir = (sp: RawParams): SortDir | undefined => pick(one(sp.dir), ["asc", "desc"] as const);

/** Default direction when a column is first sorted: names A→Z, everything else biggest/latest first. */
export const defaultDir = (sort: string): SortDir => (sort === "name" ? "asc" : "desc");

export function parseUsersQuery(sp: RawParams): UsersQuery {
  const sort = pick<UserSort>(one(sp.sort), ["joined", "name", "enrolled", "completed", "active"]) ?? "joined";
  return {
    search: one(sp.q) || undefined,
    courseId: /^\d+$/.test(one(sp.course)) ? one(sp.course) : undefined,
    status: pick<StatusFilter>(one(sp.status), [...ENROLLMENT_STATUSES, "none"]),
    sort,
    dir: dir(sp) ?? defaultDir(sort),
    page: page(sp),
  };
}

export function parseCourseStudentsQuery(sp: RawParams): CourseStudentsQuery {
  const sort =
    pick<CourseStudentSort>(one(sp.sort), ["enrolled", "name", "progress", "active", "completed"]) ?? "enrolled";
  return {
    search: one(sp.q) || undefined,
    status: pick<EnrollmentStatus>(one(sp.status), ENROLLMENT_STATUSES),
    sort,
    dir: dir(sp) ?? defaultDir(sort),
    page: page(sp),
  };
}

/** `path` with the current params, changed by `patch` (undefined removes a key). */
export function hrefWith(path: string, sp: RawParams, patch: Record<string, string | number | undefined>) {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v) out.set(k, v);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === "") out.delete(k);
    else out.set(k, String(v));
  }
  const qs = out.toString();
  return qs ? `${path}?${qs}` : path;
}
