import { Prisma, type OrgKind, type Organization, type User } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { fail, ok, type ActionResult } from "@/lib/result";
import { parseInput } from "@/lib/validation";

const FORBIDDEN = "ไม่มีสิทธิ์ดำเนินการ";
const NOT_FOUND = "ไม่พบหน่วยงาน";
const DUPLICATE = "ชื่อหน่วยงานนี้มีอยู่แล้ว";

export type OrganizationView = { id: string; name: string; kind: OrgKind; active: boolean; userCount: number };

const nameSchema = z
  .string()
  .trim()
  .min(1, "กรุณากรอกชื่อหน่วยงาน")
  .max(120, "ชื่อหน่วยงานต้องยาวไม่เกิน 120 ตัวอักษร");
const kindSchema = z.enum(["COMPANY", "CUSTOMER"], { message: "ประเภทหน่วยงานไม่ถูกต้อง" });
const createSchema = z.object({ name: nameSchema, kind: kindSchema });
const updateSchema = createSchema.extend({ active: z.boolean() });

const KIND_ORDER: Record<OrgKind, number> = { COMPANY: 0, CUSTOMER: 1 };

function isAdmin(user: Pick<User, "systemRole">): boolean {
  return user.systemRole === "ADMIN";
}

/**
 * Another organization already has this name, ignoring case. Compared with `lower()` in SQL: Prisma's
 * `mode: "insensitive"` uses ILIKE on PostgreSQL, where `_` and `%` in the name would act as wildcards.
 */
async function nameTaken(name: string, exceptId?: string): Promise<boolean> {
  const hits = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Organization" WHERE lower("name") = lower(${name}) AND "id" <> ${exceptId ?? ""} LIMIT 1`;
  return hits.length > 0;
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** Name of an organization by id; null when none is given or it no longer exists. */
export async function organizationName(id: string | null): Promise<string | null> {
  if (!id) return null;
  return (await prisma.organization.findUnique({ where: { id }, select: { name: true } }))?.name ?? null;
}

/** All organizations (or only active ones, for pickers): COMPANY first, then name in Thai order. */
export async function listOrganizations(opts: { activeOnly?: boolean } = {}): Promise<OrganizationView[]> {
  const rows = await prisma.organization.findMany({
    where: opts.activeOnly ? { active: true } : {},
    select: { id: true, name: true, kind: true, active: true, _count: { select: { users: true } } },
  });
  return rows
    .map(({ _count, ...o }) => ({ ...o, userCount: _count.users }))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name, "th"));
}

export async function createOrganization(
  user: User,
  input: { name: string; kind: OrgKind },
): Promise<ActionResult<Organization>> {
  if (!isAdmin(user)) return fail(FORBIDDEN);
  const parsed = parseInput(createSchema, input);
  if (!parsed.ok) return parsed;
  if (await nameTaken(parsed.data.name)) return fail(DUPLICATE);
  try {
    return ok(await prisma.organization.create({ data: parsed.data }));
  } catch (e) {
    if (isUniqueViolation(e)) return fail(DUPLICATE);
    throw e;
  }
}

export async function updateOrganization(
  user: User,
  id: string,
  input: { name: string; kind: OrgKind; active: boolean },
): Promise<ActionResult<Organization>> {
  if (!isAdmin(user)) return fail(FORBIDDEN);
  const parsed = parseInput(updateSchema, input);
  if (!parsed.ok) return parsed;
  const existing = await prisma.organization.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return fail(NOT_FOUND);
  if (await nameTaken(parsed.data.name, id)) return fail(DUPLICATE);
  try {
    return ok(await prisma.organization.update({ where: { id }, data: parsed.data }));
  } catch (e) {
    if (isUniqueViolation(e)) return fail(DUPLICATE);
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") return fail(NOT_FOUND);
    throw e;
  }
}

/** Refused while any user still belongs to it; deactivate it instead. */
export async function deleteOrganization(user: User, id: string): Promise<ActionResult<null>> {
  if (!isAdmin(user)) return fail(FORBIDDEN);
  return prisma.$transaction(async (tx) => {
    // Lock the row so a user cannot be moved into it between the count and the delete.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Organization" WHERE id = ${id} FOR UPDATE`;
    if (locked.length === 0) return fail(NOT_FOUND);
    const users = await tx.user.count({ where: { organizationId: id } });
    if (users > 0) return fail(`ลบไม่ได้ มีผู้ใช้ ${users} คนอยู่ในหน่วยงานนี้`);
    await tx.organization.delete({ where: { id } });
    return ok(null);
  });
}

/**
 * Any signed-in user picks their own organization (or none). The target must be active, except that keeping the
 * one already set is allowed even after it was deactivated.
 */
export async function setOwnOrganization(user: User, organizationId: string | null): Promise<ActionResult<null>> {
  if (organizationId) {
    const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { active: true } });
    const current = await prisma.user.findUnique({ where: { id: user.id }, select: { organizationId: true } });
    if (!org || (!org.active && current?.organizationId !== organizationId)) return fail("ไม่พบหน่วยงานที่เลือก");
  }
  try {
    await prisma.user.update({ where: { id: user.id }, data: { organizationId } });
  } catch (e) {
    // The organization was deleted between the check and the update.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") return fail("ไม่พบหน่วยงานที่เลือก");
    throw e;
  }
  return ok(null);
}

/** Order people by organization name (Thai collation, no organization last), then by full name. */
export function compareByOrganization<T extends { organizationName: string | null; fullName: string }>(a: T, b: T): number {
  if (a.organizationName !== b.organizationName) {
    if (a.organizationName === null) return 1;
    if (b.organizationName === null) return -1;
    const byOrg = a.organizationName.localeCompare(b.organizationName, "th");
    if (byOrg !== 0) return byOrg;
  }
  return a.fullName.localeCompare(b.fullName, "th");
}
