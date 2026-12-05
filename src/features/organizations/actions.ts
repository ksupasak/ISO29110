"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, requireUser } from "@/lib/auth/current-user";
import { formText, formValues, type FormState } from "@/lib/form";
import { createOrganization, deleteOrganization, setOwnOrganization, updateOrganization } from "./service";

function kind(formData: FormData): "COMPANY" | "CUSTOMER" {
  return formText(formData, "kind") === "CUSTOMER" ? "CUSTOMER" : "COMPANY";
}

/** Organization names show on the users list, project teams and the user menu, so refresh the whole app. */
function done(r: { ok: true } | { ok: false; error: string }, formData?: FormData): FormState {
  if (!r.ok) return { error: r.error, values: formData ? formValues(formData) : undefined };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function createOrganizationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  return done(await createOrganization(admin, { name: formText(formData, "name"), kind: kind(formData) }), formData);
}

export async function updateOrganizationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  return done(
    await updateOrganization(admin, formText(formData, "id"), {
      name: formText(formData, "name"),
      kind: kind(formData),
      active: formText(formData, "active") !== "false",
    }),
    formData,
  );
}

export async function deleteOrganizationAction(id: string): Promise<FormState> {
  const admin = await requireAdmin();
  return done(await deleteOrganization(admin, id));
}

export async function setOwnOrganizationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  return done(await setOwnOrganization(user, formText(formData, "organizationId") || null), formData);
}
