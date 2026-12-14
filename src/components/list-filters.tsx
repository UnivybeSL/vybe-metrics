"use client";

import { Search } from "lucide-react";

const field = "rounded-full bg-default px-4 py-1.5 text-sm outline-none focus:ring-2 focus:ring-accent";

/**
 * Search box + filter dropdowns for a student table. Plain GET form, so the
 * state lives in the URL; dropdowns submit on change, search on Enter.
 * Changing a filter drops `page` (it isn't carried), keeping sort and range.
 */
export function ListFilters({
  searchLabel,
  search,
  keep,
  selects,
}: {
  searchLabel: string;
  search?: string;
  /** Params to carry through (range, sort, dir). */
  keep: Record<string, string | undefined>;
  selects: { name: string; label: string; value?: string; options: { value: string; label: string }[] }[];
}) {
  return (
    <form role="search" className="flex flex-wrap items-center gap-2">
      {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label className="relative">
        <span className="sr-only">{searchLabel}</span>
        <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
        <input
          type="search"
          name="q"
          defaultValue={search}
          placeholder={searchLabel}
          className={`${field} w-56 pl-8 sm:w-72`}
        />
      </label>
      {selects.map((s) => (
        <label key={s.name}>
          <span className="sr-only">{s.label}</span>
          <select
            name={s.name}
            defaultValue={s.value ?? ""}
            onChange={(e) => e.currentTarget.form?.requestSubmit()}
            className={`${field} max-w-56 pr-8`}
          >
            <option value="">{s.label}</option>
            {s.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </form>
  );
}
