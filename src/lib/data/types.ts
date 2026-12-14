import type { DateRange } from "../range";

export type Kpi = { value: number; previous: number };
export type Point = { label: string; value: number };
/** Vybecoins earned by students vs cashed out for Leones, per bucket. */
export type CoinFlowPoint = { label: string; earned: number; cashedOut: number };

export type CourseRow = {
  id: string;
  title: string;
  status: string;
  isPaid: boolean;
  enrollments: number;
  completions: number;
  completionRate: number;
  /** Leones from individual payments for this course (course_payments). */
  revenue: number;
  /** Course Pack unlocks spent on this course in the period. */
  packUnlocks: number;
  /** Pack money allocated to this course: each unlock is worth its pack's price ÷ unlocks in the pack. */
  packRevenue: number;
  coinsAwarded: number;
};

export type Overview = {
  revenue: Kpi;
  newUsers: Kpi;
  coinsEarned: Kpi;
  completionRate: Kpi;
  revenueSeries: Point[];
  signupSeries: Point[];
  coinFlow: CoinFlowPoint[];
  topCourses: CourseRow[];
};

export type UserRow = {
  id: string;
  name: string;
  email: string;
  joinedAt: string;
  lastActiveAt: string | null;
  coinBalance: number;
  enrollments: number;
  completed: number;
};

/** completed: completed_at set · not_started: 0% progress · stalled: started but idle
 *  for STALLED_AFTER_DAYS · in_progress: everything else. */
export type EnrollmentStatus = "completed" | "in_progress" | "stalled" | "not_started";
export type StatusFilter = EnrollmentStatus | "none";

export type UserSort = "joined" | "name" | "enrolled" | "completed" | "active";
export type CourseStudentSort = "enrolled" | "name" | "progress" | "active" | "completed";
export type SortDir = "asc" | "desc";

export type UsersQuery = {
  search?: string;
  courseId?: string;
  /** Applies to the same enrollment as courseId; "none" = no matching enrollment. */
  status?: StatusFilter;
  sort: UserSort;
  dir: SortDir;
  page: number;
};

export type CourseStudentsQuery = {
  search?: string;
  status?: EnrollmentStatus;
  sort: CourseStudentSort;
  dir: SortDir;
  page: number;
};

export type UsersData = {
  totalUsers: number;
  staffCount: number;
  newUsers: Kpi;
  activeUsers: Kpi;
  signupSeries: Point[];
  users: UserRow[];
  /** Students matching the current search/filters (for pagination). */
  matching: number;
  courseOptions: { id: string; title: string }[];
};

export type StudentEnrollment = {
  courseId: string;
  courseTitle: string;
  status: EnrollmentStatus;
  /** 0–1 */
  progress: number;
  lessonsCompleted: number;
  quizzesPassed: number;
  quizzesTaken: number;
  /** Leones actually paid for this course individually. */
  amountPaid: number;
  /** Value of the Course Pack unlock(s) the student spent on this course (pack price ÷ unlocks). */
  packValue: number;
  coinsEarned: number;
  enrolledAt: string;
  lastActiveAt: string | null;
  completedAt: string | null;
};

export type StudentDetail = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  studentNumber: string | null;
  university: string | null;
  faculty: string | null;
  department: string | null;
  level: string | null;
  accountStatus: string | null;
  joinedAt: string;
  lastActiveAt: string | null;
  xp: number;
  streakDays: number;
  coinsAvailable: number;
  coinsReserved: number;
  enrollments: StudentEnrollment[];
  badges: { name: string; earnedAt: string; courseTitle: string | null }[];
  coinActivity: { id: string; description: string; delta: number; createdAt: string }[];
};

export type CourseStudentRow = {
  studentId: string;
  name: string;
  email: string;
  status: EnrollmentStatus;
  progress: number;
  lessonsCompleted: number;
  quizzesPassed: number;
  quizzesTaken: number;
  enrolledAt: string;
  lastActiveAt: string | null;
  completedAt: string | null;
};

export type CourseStudentsData = { rows: CourseStudentRow[]; matching: number };

export type MoneyRow = {
  id: string;
  userName: string;
  description: string;
  amount: number;
  status: string;
  createdAt: string;
};

/**
 * Course Packs: a student pays once for N course unlocks, spends them on paid courses of their
 * choice, and loses unspent ones when the pack's academic period is closed. The money arrives
 * at purchase; each unlock is valued at (price paid ÷ unlocks in the pack).
 */
export type CoursePackStats = {
  /** Packs paid for in the period. */
  packsSold: Kpi;
  /** Unlocks spent on courses in the period, and their allocated value. */
  unlocksSpent: Kpi;
  unlocksSpentValue: Kpi;
  /** Unspent unlocks forfeited when a period closed (by expiry date), and their value. */
  unlocksForfeited: Kpi;
  forfeitedValue: Kpi;
  /** Promotion discounts given on packs paid for in the period (standard price − price paid). */
  promoDiscounts: Kpi;
  /** Right now: unlocks paid for but not yet spent on live packs, and their value. */
  unspentUnlocks: number;
  unspentValue: number;
  /** Paid after their academic period had already closed, so never usable: candidates for refund. */
  lapsed: { count: number; leones: number };
  lapsedPacks: MoneyRow[];
};

export type RevenueData = {
  /** Leones received: course payments + course packs + resource-access purchases. */
  revenue: Kpi;
  courseRevenue: Kpi;
  coursePackRevenue: Kpi;
  resourceRevenue: Kpi;
  coursePacks: CoursePackStats;
  /** Leones paid out to students for cashed-out vybecoins. */
  payouts: Kpi;
  netRevenue: Kpi;
  pendingPayouts: { count: number; leones: number };
  coinsEarned: Kpi;
  coinsCashedOut: Kpi;
  /** Coins students hold (available + reserved) — what Univybe would owe if all were cashed out. */
  outstandingCoins: number;
  rate: { coins: number; leones: number };
  revenueSeries: Point[];
  coinFlow: CoinFlowPoint[];
  recentPayments: MoneyRow[];
  recentCashOuts: MoneyRow[];
};

export type CoursesData = {
  publishedCourses: number;
  draftCourses: number;
  enrollments: Kpi;
  completions: Kpi;
  completionRate: Kpi;
  enrollmentSeries: Point[];
  courses: CourseRow[];
};

export type CourseDetail = {
  course: CourseRow;
  enrollmentSeries: Point[];
  completionSeries: Point[];
};

export interface DataSource {
  readonly isDemo: boolean;
  getOverview(range: DateRange): Promise<Overview>;
  getUsers(range: DateRange, query: UsersQuery): Promise<UsersData>;
  /** Lifetime view of one student; null if not found (or no database). */
  getStudent(id: string): Promise<StudentDetail | null>;
  getCourseStudents(courseId: string, query: CourseStudentsQuery): Promise<CourseStudentsData>;
  getRevenue(range: DateRange): Promise<RevenueData>;
  getCourses(range: DateRange): Promise<CoursesData>;
  getCourseDetail(id: string, range: DateRange): Promise<CourseDetail | null>;
}
