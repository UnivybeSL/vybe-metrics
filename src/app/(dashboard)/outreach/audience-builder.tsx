"use client";

import { Button, Card } from "@heroui/react";
import { Check, Loader2, Minus, Plus, RotateCcw, Search, UserMinus, UserPlus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { formatDate, formatNumber } from "@/lib/format";
import { EMPTY_FILTER, ENROLLMENT_LABELS, NONE, hasNoFilters, type AudienceFilter, type EnrollmentFilter } from "@/lib/outreach/audience";
import type { AudienceOptions, AudiencePreview, Option, StudentRef } from "@/lib/outreach/data";
import { previewAudienceAction, saveAudienceAction, searchStudentsAction } from "./actions";

const field = "rounded-full bg-default px-4 py-1.5 text-sm outline-none focus:ring-2 focus:ring-accent";
const BY_KEY = "outreach:by";

type Props = {
  options: AudienceOptions;
  initial: AudienceFilter;
  initialRefs: StudentRef[];
  initialPreview: AudiencePreview;
  audience?: { id: string; name: string };
  canSave: boolean;
  justSaved?: boolean;
};

export function AudienceBuilder({ options, initial, initialRefs, initialPreview, audience, canSave, justSaved }: Props) {
  const [filter, setFilter] = useState<AudienceFilter>(initial);
  const [refs, setRefs] = useState<Record<string, StudentRef>>(() => Object.fromEntries(initialRefs.map((r) => [r.id, r])));
  const [preview, setPreview] = useState(initialPreview);
  const [loading, setLoading] = useState(false);
  const first = useRef(true);
  const requestId = useRef(0);

  const set = <K extends keyof AudienceFilter>(key: K, value: AudienceFilter[K]) => setFilter((f) => ({ ...f, [key]: value }));

  // Re-count the audience shortly after the filters stop changing.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = ++requestId.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const next = await previewAudienceAction(filter);
        if (id === requestId.current) setPreview(next);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [filter]);

  /* ---- cascading university → faculty → department ---- */
  const visibleFaculties = (universityIds: string[]) => narrow(options.faculties, universityIds, true);
  const visibleDepartments = (universityIds: string[], facultyIds: string[]) => {
    if (facultyIds.length) return narrow(options.departments, facultyIds, false);
    if (universityIds.length) {
      const parents = visibleFaculties(universityIds).filter((o) => o.value !== NONE).map((o) => o.value);
      return narrow(options.departments, parents, false);
    }
    return options.departments;
  };
  const faculties = useMemo(() => visibleFaculties(filter.universityIds), [filter.universityIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const departments = useMemo(() => visibleDepartments(filter.universityIds, filter.facultyIds), [filter.universityIds, filter.facultyIds]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Changing a parent drops picks that are no longer visible, so nothing filters invisibly. */
  const setPlace = (universityIds: string[], facultyIds: string[]) =>
    setFilter((f) => {
      const fac = new Set(visibleFaculties(universityIds).map((o) => o.value));
      const keptFaculties = facultyIds.filter((id) => fac.has(id));
      const dep = new Set(visibleDepartments(universityIds, keptFaculties).map((o) => o.value));
      return { ...f, universityIds, facultyIds: keptFaculties, departmentIds: f.departmentIds.filter((id) => dep.has(id)) };
    });

  /* ---- hand-picked students ---- */
  const pick = (s: StudentRef, list: "include" | "exclude") => {
    setRefs((r) => ({ ...r, [s.id]: s }));
    setFilter((f) => {
      const other = list === "include" ? "exclude" : "include";
      return { ...f, [list]: [...new Set([...f[list], s.id])], [other]: f[other].filter((id) => id !== s.id) };
    });
  };
  const unpick = (id: string, list: "include" | "exclude") => set(list, filter[list].filter((x) => x !== id));

  const reset = () => setFilter({ ...EMPTY_FILTER });
  const empty = hasNoFilters(filter);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-4">
        <Section title="Where they study" hint="Pick several to include any of them. Faculties and departments narrow to your picks above.">
          <PillGroup label="University" options={options.universities} value={filter.universityIds} onChange={(v) => setPlace(v, filter.facultyIds)} />
          <PillGroup label="Faculty" options={faculties} value={filter.facultyIds} onChange={(v) => setPlace(filter.universityIds, v)} />
          <PillGroup label="Department" options={departments} value={filter.departmentIds} onChange={(v) => set("departmentIds", v)} />
        </Section>

        <Section title="Level">
          <PillGroup label="Level" hideLabel options={options.levels} value={filter.levels} onChange={(v) => set("levels", v)} />
        </Section>

        <Section title="Joining and activity">
          <div className="flex flex-wrap items-end gap-3">
            <LabeledField label="Joined from">
              <input type="date" value={filter.joinedFrom} max={filter.joinedTo || undefined} onChange={(e) => set("joinedFrom", e.target.value)} className={field} />
            </LabeledField>
            <LabeledField label="Joined to">
              <input type="date" value={filter.joinedTo} min={filter.joinedFrom || undefined} onChange={(e) => set("joinedTo", e.target.value)} className={field} />
            </LabeledField>
            <LabeledField label="Last active">
              <select
                className={`${field} pr-8`}
                value={activityValue(filter)}
                onChange={(e) => {
                  const [kind, days] = e.target.value.split(":");
                  setFilter((f) => ({
                    ...f,
                    inactiveDays: kind === "inactive" ? Number(days) : 0,
                    activeWithinDays: kind === "active" ? Number(days) : 0,
                  }));
                }}
              >
                <option value="">Any time</option>
                <option value="active:7">Active in the last 7 days</option>
                <option value="active:30">Active in the last 30 days</option>
                <option value="inactive:7">Inactive for 7+ days</option>
                <option value="inactive:14">Inactive for 14+ days</option>
                <option value="inactive:30">Inactive for 30+ days</option>
                {activityValue(filter) && !ACTIVITY_PRESETS.includes(activityValue(filter)) && (
                  <option value={activityValue(filter)}>Custom</option>
                )}
              </select>
            </LabeledField>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <NumberField label="Min. streak (days)" value={filter.minStreak} onChange={(v) => set("minStreak", v)} />
            <NumberField label="Min. XP" value={filter.minXp} onChange={(v) => set("minXp", v)} />
            <NumberField label="Min. Vybecoins" value={filter.minCoins} onChange={(v) => set("minCoins", v)} />
          </div>
        </Section>

        <Section title="Learning">
          <LabeledField label="Enrollment">
            <select className={`${field} pr-8`} value={filter.enrollment} onChange={(e) => set("enrollment", e.target.value as EnrollmentFilter)}>
              <option value="">Any</option>
              {Object.entries(ENROLLMENT_LABELS).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </LabeledField>
          {filter.enrollment !== "none" && (
            <PillGroup label="Enrolled in course" options={options.courses} value={filter.courseIds} onChange={(v) => set("courseIds", v)} />
          )}
        </Section>

        <Section title="Hand-picked students" hint="Added students get the email even if they don't match the filters. Excluded students never do.">
          <StudentSearch onPick={pick} />
          <PickedList title="Always include" icon={UserPlus} ids={filter.include} refs={refs} onRemove={(id) => unpick(id, "include")} />
          <PickedList title="Always exclude" icon={UserMinus} ids={filter.exclude} refs={refs} onRemove={(id) => unpick(id, "exclude")} />
        </Section>
      </div>

      <aside className="flex flex-col gap-4 xl:sticky xl:top-6 xl:self-start">
        <Card className="rounded-3xl bg-accent text-accent-foreground">
          <Card.Content className="gap-1 py-1">
            <p className="flex items-center gap-2 text-sm text-accent-foreground/80">
              Will receive this email
              {loading && <Loader2 size={14} className="animate-spin" aria-label="Updating" />}
            </p>
            <p className="text-4xl font-semibold tracking-tight tabular-nums" aria-live="polite">
              {formatNumber(preview.recipients)}
              <span className="ml-2 text-base font-normal">student{preview.recipients === 1 ? "" : "s"}</span>
            </p>
            <p className="text-xs text-accent-foreground/80">
              {empty ? `All ${formatNumber(options.totalStudents)} students` : `Out of ${formatNumber(options.totalStudents)} students`}
              {preview.suppressed > 0 && ` · ${formatNumber(preview.suppressed)} unsubscribed or bounced, left out`}
            </p>
          </Card.Content>
        </Card>
        <Button variant="secondary" size="sm" onPress={reset} isDisabled={empty && !filter.include.length && !filter.exclude.length}>
          <RotateCcw size={14} /> Clear all filters
        </Button>
        <SaveForm filter={filter} audience={audience} canSave={canSave} justSaved={justSaved} />
      </aside>

      <div className="xl:col-span-2">
        <PreviewTable preview={preview} loading={loading} onExclude={(s) => pick(s, "exclude")} />
      </div>
    </div>
  );
}

/* ---------------- pieces ---------------- */

const ACTIVITY_PRESETS = ["active:7", "active:30", "inactive:7", "inactive:14", "inactive:30"];
const activityValue = (f: AudienceFilter) =>
  f.inactiveDays ? `inactive:${f.inactiveDays}` : f.activeWithinDays ? `active:${f.activeWithinDays}` : "";

/** Options whose parent is in `parents`, plus "Not set". With no parents: everything, or only "Not set". */
function narrow(all: Option[], parents: string[], allWhenEmpty: boolean) {
  if (!parents.length) return allWhenEmpty ? all : all.filter((o) => o.value === NONE);
  const set = new Set(parents);
  return all.filter((o) => o.value === NONE || (o.parent && set.has(o.parent)));
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Card className="rounded-3xl">
      <Card.Header>
        <Card.Title className="font-heading text-lg font-semibold">{title}</Card.Title>
        {hint && <Card.Description className="text-xs">{hint}</Card.Description>}
      </Card.Header>
      <Card.Content className="flex flex-col gap-4">{children}</Card.Content>
    </Card>
  );
}

function LabeledField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      {children}
    </label>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <LabeledField label={label}>
      <input
        type="number"
        min={0}
        inputMode="numeric"
        value={value || ""}
        placeholder="Any"
        onChange={(e) => onChange(Math.max(0, Math.floor(Number(e.target.value)) || 0))}
        className={`${field} w-36`}
      />
    </LabeledField>
  );
}

function PillGroup({
  label,
  hideLabel,
  options,
  value,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  options: Option[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const selected = new Set(value);
  const toggle = (v: string) => onChange(selected.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className={hideLabel ? "sr-only" : "mb-2 flex items-center gap-2 text-xs text-muted"}>
        {label}
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="text-accent hover:underline">
            clear
          </button>
        )}
      </legend>
      {options.length === 0 ? (
        <p className="text-sm text-muted">Nothing to choose from yet.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {options.map((o) => {
            const on = selected.has(o.value);
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(o.value)}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors ${
                  on
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-separator bg-surface hover:border-accent/60"
                } ${o.value === NONE ? "italic" : ""}`}
              >
                {on && <Check size={13} aria-hidden />}
                {o.label}
                <span className={`text-xs tabular-nums ${on ? "text-accent-foreground/80" : "text-muted"}`}>{o.count}</span>
              </button>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

function StudentSearch({ onPick }: { onPick: (s: StudentRef, list: "include" | "exclude") => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<StudentRef[]>([]);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (q.trim().length < 2) return; // the results list is hidden below 2 characters
    const t = setTimeout(() => start(async () => setResults(await searchStudentsAction(q))), 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="flex flex-col gap-2">
      <label className="relative w-full sm:w-96">
        <span className="sr-only">Search students</span>
        <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name, email, phone or student ID…"
          className={`${field} w-full pl-8`}
        />
      </label>
      {q.trim().length >= 2 && (
        <ul className="flex flex-col divide-y divide-separator rounded-2xl border border-separator">
          {results.length === 0 && <li className="px-3 py-2 text-sm text-muted">{pending ? "Searching…" : "No students found."}</li>}
          {results.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span>
                <span className="font-medium">{s.name}</span> <span className="text-xs text-muted">{s.email}</span>
              </span>
              <span className="flex gap-1">
                <SmallButton onClick={() => onPick(s, "include")}>
                  <Plus size={13} /> Include
                </SmallButton>
                <SmallButton onClick={() => onPick(s, "exclude")}>
                  <Minus size={13} /> Exclude
                </SmallButton>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SmallButton({ onClick, children, label }: { onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex items-center gap-1 rounded-full bg-default px-2.5 py-1 text-xs hover:bg-accent hover:text-accent-foreground"
    >
      {children}
    </button>
  );
}

function PickedList({
  title,
  icon: Icon,
  ids,
  refs,
  onRemove,
}: {
  title: string;
  icon: typeof UserPlus;
  ids: string[];
  refs: Record<string, StudentRef>;
  onRemove: (id: string) => void;
}) {
  if (!ids.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-1.5 text-xs text-muted">
        <Icon size={13} /> {title} ({ids.length})
      </p>
      <div className="flex flex-wrap gap-2">
        {ids.map((id) => (
          <span key={id} className="flex items-center gap-1 rounded-full bg-default py-1 pr-1 pl-3 text-sm">
            {refs[id]?.name ?? `Student #${id}`}
            <button type="button" onClick={() => onRemove(id)} aria-label={`Remove ${refs[id]?.name ?? id}`} className="rounded-full p-0.5 hover:bg-surface">
              <X size={13} />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

function SaveForm({
  filter,
  audience,
  canSave,
  justSaved,
}: {
  filter: AudienceFilter;
  audience?: { id: string; name: string };
  canSave: boolean;
  justSaved?: boolean;
}) {
  const [name, setName] = useState(audience?.name ?? "");
  const byRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  // Remember "Your name" on this browser (a convenience only; the server requires it on every save).
  useEffect(() => {
    try {
      if (byRef.current && !byRef.current.value) byRef.current.value = localStorage.getItem(BY_KEY) ?? "";
    } catch {}
  }, []);

  const save = () =>
    start(async () => {
      setError(undefined);
      const by = byRef.current?.value ?? "";
      try {
        localStorage.setItem(BY_KEY, by.trim());
      } catch {}
      const res = await saveAudienceAction({ id: audience?.id, name, by, filter });
      if (res?.error) setError(res.error);
    });

  return (
    <Card className="rounded-3xl">
      <Card.Header>
        <Card.Title className="font-heading text-lg font-semibold">{audience ? "Update audience" : "Save as audience"}</Card.Title>
        <Card.Description className="text-xs">Saved audiences re-check who matches every time you send, so new students are included.</Card.Description>
      </Card.Header>
      <Card.Content className="flex flex-col gap-3">
        {!canSave ? (
          <p className="text-sm text-muted">
            Saving is off until <code>OUTREACH_DATABASE_URL</code> is set (see <code>db/outreach.sql</code>).
          </p>
        ) : (
          <>
            <LabeledField label="Audience name">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. FBC · 200 level · inactive" maxLength={120} className={field} />
            </LabeledField>
            <LabeledField label="Your name">
              <input ref={byRef} defaultValue="" placeholder="Who's saving this?" maxLength={80} className={field} />
            </LabeledField>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            {justSaved && !error && !pending && (
              <p role="status" className="text-sm text-success">
                Saved.
              </p>
            )}
            <Button variant="primary" onPress={save} isDisabled={pending}>
              {pending ? "Saving…" : audience ? "Save changes" : "Save audience"}
            </Button>
          </>
        )}
      </Card.Content>
    </Card>
  );
}

function PreviewTable({ preview, loading, onExclude }: { preview: AudiencePreview; loading: boolean; onExclude: (s: StudentRef) => void }) {
  const shown = preview.sample.length;
  const total = preview.recipients + preview.suppressed;
  return (
    <Card className={`rounded-3xl transition-opacity ${loading ? "opacity-60" : ""}`}>
      <Card.Header>
        <Card.Title className="font-heading text-lg font-semibold">Who&apos;s in this audience</Card.Title>
        <Card.Description className="text-xs">
          {total > shown ? `Showing ${shown} of ${formatNumber(total)}, sorted by name.` : "Everyone who matches, sorted by name."} Check it before you send.
        </Card.Description>
      </Card.Header>
      <Card.Content>
        <div className="-mx-2 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-separator text-xs text-muted">
                {["Student", "University", "Department", "Level", "Last active", ""].map((h, i) => (
                  <th key={i} className="px-2 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="[&_td]:px-2 [&_td]:py-2.5 [&_tr]:border-b [&_tr]:border-separator [&_tr:last-child]:border-0">
              {preview.sample.map((s) => (
                <tr key={s.id} className={s.suppressed ? "text-muted" : ""}>
                  <td>
                    <span className="block font-medium">{s.name}</span>
                    <span className="text-xs text-muted">
                      {s.email}
                      {s.suppressed && " · unsubscribed/bounced, won't receive"}
                    </span>
                  </td>
                  <td>{s.university ?? <Unset />}</td>
                  <td>{s.department ?? <Unset />}</td>
                  <td>{s.level ?? <Unset />}</td>
                  <td className="tabular-nums">{s.lastActiveAt ? formatDate(s.lastActiveAt) : "—"}</td>
                  <td className="text-right">
                    <SmallButton onClick={() => onExclude(s)} label={`Exclude ${s.name}`}>
                      <Minus size={13} /> Exclude
                    </SmallButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown === 0 && <p className="py-8 text-center text-sm text-muted">No students match these filters.</p>}
        </div>
      </Card.Content>
    </Card>
  );
}

const Unset = () => <span className="text-muted italic">Not set</span>;
