import { Chip } from "@heroui/react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { EnrollmentStatus, SortDir } from "@/lib/data/types";
import { PAGE_SIZE } from "@/lib/config";
import { formatNumber, formatPercent } from "@/lib/format";
import { STATUS_LABELS, defaultDir, hrefWith, type RawParams } from "@/lib/list-query";

/** Column header that sorts the table via the URL; clicking the active column flips direction. */
export function SortHeader({
  label,
  sortKey,
  sort,
  dir,
  path,
  sp,
}: {
  label: string;
  sortKey: string;
  sort: string;
  dir: SortDir;
  path: string;
  sp: RawParams;
}) {
  const active = sort === sortKey;
  const next: SortDir = active ? (dir === "asc" ? "desc" : "asc") : defaultDir(sortKey);
  const Icon = dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <Link
      href={hrefWith(path, sp, { sort: sortKey, dir: next, page: undefined })}
      scroll={false}
      aria-label={`Sort by ${label}`}
      className={`inline-flex items-center gap-1 hover:text-foreground ${active ? "text-foreground" : ""}`}
    >
      {label}
      {active && <Icon size={12} aria-hidden />}
    </Link>
  );
}

export function Pagination({ path, sp, page, total }: { path: string; sp: RawParams; page: number; total: number }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (total === 0) return null;
  const from = (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(total, page * PAGE_SIZE);
  const btn = "flex size-8 items-center justify-center rounded-full bg-default";
  return (
    <nav aria-label="Pagination" className="mt-3 flex items-center justify-between text-xs text-muted">
      <span>
        {formatNumber(from)}–{formatNumber(to)} of {formatNumber(total)}
      </span>
      <span className="flex items-center gap-2">
        {page > 1 ? (
          <Link href={hrefWith(path, sp, { page: page - 1 })} scroll={false} aria-label="Previous page" className={`${btn} hover:text-foreground`}>
            <ChevronLeft size={16} />
          </Link>
        ) : (
          <span className={`${btn} opacity-40`} aria-hidden>
            <ChevronLeft size={16} />
          </span>
        )}
        <span>
          Page {page} of {pages}
        </span>
        {page < pages ? (
          <Link href={hrefWith(path, sp, { page: page + 1 })} scroll={false} aria-label="Next page" className={`${btn} hover:text-foreground`}>
            <ChevronRight size={16} />
          </Link>
        ) : (
          <span className={`${btn} opacity-40`} aria-hidden>
            <ChevronRight size={16} />
          </span>
        )}
      </span>
    </nav>
  );
}

const STATUS_COLOR = {
  completed: "success",
  in_progress: "accent",
  stalled: "warning",
  not_started: "default",
} as const;

export function EnrollmentStatusChip({ status }: { status: EnrollmentStatus }) {
  return (
    <Chip size="sm" variant="soft" color={STATUS_COLOR[status]}>
      {STATUS_LABELS[status]}
    </Chip>
  );
}

/** Compact progress bar with the percentage beside it. */
export function ProgressBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(1, value));
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span
        role="progressbar"
        aria-valuenow={Math.round(pct * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 w-20 overflow-hidden rounded-full bg-default"
      >
        <span className="block h-full rounded-full bg-accent" style={{ width: `${pct * 100}%` }} />
      </span>
      <span className="w-12 text-right">{formatPercent(pct)}</span>
    </span>
  );
}
