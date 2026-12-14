/** Shown until the outreach database is connected; the builder still works, saving doesn't. */
export function OutreachSetupNotice({ outreachDb }: { outreachDb: boolean }) {
  if (outreachDb) return null;
  return (
    <div role="status" className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
      <strong>Saving is off.</strong> You can build and preview audiences, but to save them run{" "}
      <code>db/outreach.sql</code> on the Neon primary and set <code>OUTREACH_DATABASE_URL</code> in <code>.env.local</code>.
    </div>
  );
}
