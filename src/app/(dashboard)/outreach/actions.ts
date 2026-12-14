"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { parseFilter } from "@/lib/outreach/audience";
import {
  deleteAudience,
  hasOutreachDb,
  previewAudience,
  requireSession,
  saveAudience,
  searchStudents,
  type AudiencePreview,
  type StudentRef,
} from "@/lib/outreach/data";

/* Server actions are reachable by direct POST, so each one re-checks the session
   and re-validates its input rather than trusting the builder UI. */

export async function previewAudienceAction(rawFilter: unknown): Promise<AudiencePreview> {
  await requireSession();
  return previewAudience(parseFilter(rawFilter));
}

export async function searchStudentsAction(query: unknown): Promise<StudentRef[]> {
  await requireSession();
  return searchStudents(typeof query === "string" ? query : "");
}

export type SaveAudienceResult = { error?: string };

export async function saveAudienceAction(input: {
  id?: string;
  name: unknown;
  by: unknown;
  filter: unknown;
}): Promise<SaveAudienceResult> {
  await requireSession();
  if (!hasOutreachDb()) return { error: "Saving needs OUTREACH_DATABASE_URL. See db/outreach.sql." };
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 120) : "";
  const by = typeof input.by === "string" ? input.by.trim().slice(0, 80) : "";
  if (!name) return { error: "Give the audience a name." };
  if (!by) return { error: "Add your name so the team knows who saved it." };
  const id = input.id && /^\d+$/.test(input.id) ? input.id : undefined;

  let savedId: string;
  try {
    savedId = await saveAudience({ id, name, by, filter: parseFilter(input.filter) });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save the audience." };
  }
  revalidatePath("/outreach");
  redirect(`/outreach/audiences/${savedId}?saved=1`);
}

export async function deleteAudienceAction(formData: FormData) {
  await requireSession();
  if (!hasOutreachDb()) return;
  await deleteAudience(String(formData.get("id") ?? ""));
  revalidatePath("/outreach");
  redirect("/outreach");
}
