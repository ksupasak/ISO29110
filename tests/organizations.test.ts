import { beforeEach, describe, expect, test } from "vitest";
import type { Organization, User } from "@prisma/client";
import { prisma } from "@/lib/db";
import { resetDb } from "./setup/db";
import {
  compareByOrganization,
  createOrganization,
  deleteOrganization,
  listOrganizations,
  setOwnOrganization,
  updateOrganization,
} from "@/features/organizations/service";
import { createUser, listUsers, updateUser } from "@/features/users/service";
import { listMembers } from "@/features/members/service";
import { createProject } from "@/features/projects/service";
import { addAttendee, createMeeting } from "@/features/meetings/service";
import { ORG_KIND_LABEL, withOrganization } from "@/lib/labels";

const denied = { ok: false, error: "ไม่มีสิทธิ์ดำเนินการ" };

function must<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

let n = 0;
const mkUser = (fullName: string, extra: { systemRole?: "ADMIN" | "USER"; organizationId?: string | null } = {}) => {
  n += 1;
  return prisma.user.create({ data: { username: `org${n}`, passwordHash: "x", fullName, ...extra } });
};

let admin: User;
let plain: User;

beforeEach(async () => {
  await resetDb();
  admin = await mkUser("ผู้ดูแล", { systemRole: "ADMIN" });
  plain = await mkUser("ผู้ใช้");
});

describe("organization CRUD", () => {
  test("admin creates, updates and deletes; names are trimmed", async () => {
    const o = must(await createOrganization(admin, { name: "  กรมทดสอบ  ", kind: "CUSTOMER" }));
    expect(o).toMatchObject({ name: "กรมทดสอบ", kind: "CUSTOMER", active: true });
    const u = must(await updateOrganization(admin, o.id, { name: "กรมทดสอบใหม่", kind: "COMPANY", active: false }));
    expect(u).toMatchObject({ name: "กรมทดสอบใหม่", kind: "COMPANY", active: false });
    expect(await deleteOrganization(admin, o.id)).toEqual({ ok: true, data: null });
    expect(await prisma.organization.count()).toBe(0);
  });

  test("non-admin is refused on create, update and delete", async () => {
    const o = must(await createOrganization(admin, { name: "ESM", kind: "COMPANY" }));
    expect(await createOrganization(plain, { name: "X", kind: "COMPANY" })).toEqual(denied);
    expect(await updateOrganization(plain, o.id, { name: "Y", kind: "COMPANY", active: true })).toEqual(denied);
    expect(await deleteOrganization(plain, o.id)).toEqual(denied);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: o.id } })).name).toBe("ESM");
  });

  test("name is required and at most 120 characters", async () => {
    expect((await createOrganization(admin, { name: "   ", kind: "COMPANY" })).ok).toBe(false);
    expect((await createOrganization(admin, { name: "ก".repeat(121), kind: "COMPANY" })).ok).toBe(false);
    expect((await createOrganization(admin, { name: "ก".repeat(120), kind: "COMPANY" })).ok).toBe(true);
  });

  test("duplicate name refused case-insensitively, on create and on rename", async () => {
    const dup = { ok: false, error: "ชื่อหน่วยงานนี้มีอยู่แล้ว" };
    must(await createOrganization(admin, { name: "Acme Co", kind: "CUSTOMER" }));
    const other = must(await createOrganization(admin, { name: "Other", kind: "CUSTOMER" }));
    expect(await createOrganization(admin, { name: "ACME co", kind: "COMPANY" })).toEqual(dup);
    expect(await updateOrganization(admin, other.id, { name: " acme CO ", kind: "CUSTOMER", active: true })).toEqual(dup);
    // Renaming to itself in another case is fine.
    expect((await updateOrganization(admin, other.id, { name: "OTHER", kind: "CUSTOMER", active: true })).ok).toBe(true);
  });

  test("_ and % in a name are plain characters, not wildcards", async () => {
    must(await createOrganization(admin, { name: "AxB", kind: "CUSTOMER" }));
    must(await createOrganization(admin, { name: "Pre 50 Co", kind: "CUSTOMER" }));
    expect((await createOrganization(admin, { name: "A_B", kind: "CUSTOMER" })).ok).toBe(true);
    expect((await createOrganization(admin, { name: "Pre%Co", kind: "CUSTOMER" })).ok).toBe(true);
    expect((await createOrganization(admin, { name: "a_b", kind: "CUSTOMER" })).ok).toBe(false);
  });

  test("update and delete of a missing organization", async () => {
    expect((await updateOrganization(admin, "nope", { name: "x", kind: "COMPANY", active: true })).ok).toBe(false);
    expect((await deleteOrganization(admin, "nope")).ok).toBe(false);
  });

  test("delete is refused with the number of users still in it", async () => {
    const o = must(await createOrganization(admin, { name: "ESM", kind: "COMPANY" }));
    await mkUser("ก", { organizationId: o.id });
    await mkUser("ข", { organizationId: o.id });
    expect(await deleteOrganization(admin, o.id)).toEqual({ ok: false, error: "ลบไม่ได้ มีผู้ใช้ 2 คนอยู่ในหน่วยงานนี้" });
    expect(await prisma.organization.count()).toBe(1);
  });

  test("list: COMPANY first then name in Thai order, with user counts; activeOnly hides inactive", async () => {
    const c1 = must(await createOrganization(admin, { name: "ข บริษัท", kind: "COMPANY" }));
    must(await createOrganization(admin, { name: "ก ลูกค้า", kind: "CUSTOMER" }));
    must(await createOrganization(admin, { name: "ก บริษัท", kind: "COMPANY" }));
    const off = must(await createOrganization(admin, { name: "ค ลูกค้า", kind: "CUSTOMER" }));
    must(await updateOrganization(admin, off.id, { name: off.name, kind: "CUSTOMER", active: false }));
    await mkUser("ก", { organizationId: c1.id });
    const all = await listOrganizations();
    expect(all.map((o) => o.name)).toEqual(["ก บริษัท", "ข บริษัท", "ก ลูกค้า", "ค ลูกค้า"]);
    expect(all.find((o) => o.id === c1.id)).toEqual({ id: c1.id, name: "ข บริษัท", kind: "COMPANY", active: true, userCount: 1 });
    expect((await listOrganizations({ activeOnly: true })).map((o) => o.name)).toEqual(["ก บริษัท", "ข บริษัท", "ก ลูกค้า"]);
  });

  test("kind labels", () => {
    expect(ORG_KIND_LABEL).toEqual({ COMPANY: "บริษัท", CUSTOMER: "ลูกค้า" });
  });
});

describe("own organization", () => {
  let esm: Organization;
  beforeEach(async () => {
    esm = must(await createOrganization(admin, { name: "ESM", kind: "COMPANY" }));
  });

  test("any user sets and clears their own organization", async () => {
    expect(await setOwnOrganization(plain, esm.id)).toEqual({ ok: true, data: null });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: plain.id } })).organizationId).toBe(esm.id);
    expect(await setOwnOrganization(plain, null)).toEqual({ ok: true, data: null });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: plain.id } })).organizationId).toBeNull();
  });

  test("a deactivated organization is not selectable but stays on users who have it", async () => {
    await prisma.user.update({ where: { id: admin.id }, data: { organizationId: esm.id } });
    must(await updateOrganization(admin, esm.id, { name: "ESM", kind: "COMPANY", active: false }));
    expect((await setOwnOrganization(plain, esm.id)).ok).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: plain.id } })).organizationId).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).organizationId).toBe(esm.id);
    // Re-saving the same (inactive) organization is not a change and is allowed.
    expect((await setOwnOrganization(admin, esm.id)).ok).toBe(true);
    const listed = must(await listUsers(admin)).find((u) => u.id === admin.id);
    expect(listed).toMatchObject({ organizationId: esm.id, organizationName: "ESM" });
  });

  test("an unknown organization id is refused", async () => {
    expect((await setOwnOrganization(plain, "nope")).ok).toBe(false);
  });
});

describe("users carry an organization", () => {
  test("admin sets it on create and update; list is sorted by organization then name", async () => {
    const esm = must(await createOrganization(admin, { name: "ESM", kind: "COMPANY" }));
    const cust = must(await createOrganization(admin, { name: "กรมลูกค้า", kind: "CUSTOMER" }));
    const u = must(
      await createUser(admin, { username: "somchai", fullName: "สมชาย", password: "password1", systemRole: "USER", organizationId: cust.id }),
    );
    expect(u).toMatchObject({ organizationId: cust.id, organizationName: "กรมลูกค้า" });
    const upd = must(await updateUser(admin, u.id, { fullName: "สมชาย", systemRole: "USER", organizationId: esm.id }));
    expect(upd).toMatchObject({ organizationId: esm.id, organizationName: "ESM" });
    const cleared = must(await updateUser(admin, u.id, { fullName: "สมชาย", systemRole: "USER", organizationId: null }));
    expect(cleared).toMatchObject({ organizationId: null, organizationName: null });
    expect((await updateUser(admin, u.id, { fullName: "สมชาย", systemRole: "USER", organizationId: "nope" })).ok).toBe(false);

    await prisma.user.update({ where: { id: plain.id }, data: { organizationId: cust.id } });
    await prisma.user.update({ where: { id: admin.id }, data: { organizationId: esm.id } });
    const names = must(await listUsers(admin)).map((x) => x.fullName);
    // "th" collation puts Thai before Latin: กรมลูกค้า < ESM; สมชาย has no organization now and sorts last.
    expect(names).toEqual(["ผู้ใช้", "ผู้ดูแล", "สมชาย"]);
  });

  test("an update without organizationId leaves it unchanged", async () => {
    const esm = must(await createOrganization(admin, { name: "ESM", kind: "COMPANY" }));
    await prisma.user.update({ where: { id: plain.id }, data: { organizationId: esm.id } });
    must(await updateUser(admin, plain.id, { fullName: "ผู้ใช้", systemRole: "USER" }));
    expect((await prisma.user.findUniqueOrThrow({ where: { id: plain.id } })).organizationId).toBe(esm.id);
  });

  test("deleting an organization row directly sets users' organization to null", async () => {
    const esm = must(await createOrganization(admin, { name: "ESM", kind: "COMPANY" }));
    await prisma.user.update({ where: { id: plain.id }, data: { organizationId: esm.id } });
    await prisma.organization.delete({ where: { id: esm.id } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: plain.id } })).organizationId).toBeNull();
  });
});

describe("compareByOrganization", () => {
  test("organization name (Thai collation), no organization last, then full name", () => {
    const rows = [
      { organizationName: null, fullName: "กมล" },
      { organizationName: "ข้าราชการ", fullName: "สมศรี" },
      { organizationName: "กรมทดสอบ", fullName: "วิชัย" },
      { organizationName: "ข้าราชการ", fullName: "กานดา" },
      { organizationName: null, fullName: "ขจร" },
      { organizationName: "กรมทดสอบ", fullName: "เกษม" },
    ];
    expect([...rows].sort(compareByOrganization).map((r) => `${r.organizationName ?? "-"}/${r.fullName}`)).toEqual([
      "กรมทดสอบ/เกษม",
      "กรมทดสอบ/วิชัย",
      "ข้าราชการ/กานดา",
      "ข้าราชการ/สมศรี",
      "-/กมล",
      "-/ขจร",
    ]);
  });

  test("picker label adds the organization when there is one", () => {
    expect(withOrganization("สมชาย", "ESM")).toBe("สมชาย — ESM");
    expect(withOrganization("สมชาย", null)).toBe("สมชาย");
  });
});

describe("project members", () => {
  let pid: string;
  let pm: User;
  let cust: User;
  let none: User;

  beforeEach(async () => {
    const esm = must(await createOrganization(admin, { name: "ESM", kind: "COMPANY" }));
    const customer = must(await createOrganization(admin, { name: "กรมลูกค้า", kind: "CUSTOMER" }));
    none = await mkUser("ก ไม่มีหน่วยงาน");
    cust = await mkUser("ข ลูกค้า", { organizationId: customer.id });
    pm = await mkUser("ค ผู้จัดการ", { organizationId: esm.id });
    pid = must(await createProject(admin, { code: "ORG-1", name: "ทดสอบ", pmUserId: pm.id })).id;
    for (const u of [none, cust]) {
      await prisma.projectMember.create({ data: { projectId: pid, userId: u.id, roles: ["AN"], primaryRole: "AN" } });
    }
  });

  test("listMembers carries organizationName and is sorted by organization, no organization last", async () => {
    const members = await listMembers(pm, pid);
    expect(members.map((m) => [m.fullName, m.organizationName])).toEqual([
      ["ข ลูกค้า", "กรมลูกค้า"],
      ["ค ผู้จัดการ", "ESM"],
      ["ก ไม่มีหน่วยงาน", null],
    ]);
  });

  test("adding a member attendee pre-fills the organization; typed value and outsiders are kept", async () => {
    const m = must(await createMeeting(pm, pid, { topic: "ประชุม", meetingDate: new Date("2026-12-05T00:00:00.000Z") }));
    expect(must(await addAttendee(pm, m.id, { userId: cust.id })).organization).toBe("กรมลูกค้า");
    expect(must(await addAttendee(pm, m.id, { userId: none.id })).organization).toBeNull();
    expect(must(await addAttendee(pm, m.id, { userId: pm.id, organization: "พิมพ์เอง" })).organization).toBe("พิมพ์เอง");
    expect(must(await addAttendee(pm, m.id, { fullName: "คนนอก" })).organization).toBeNull();
  });
});
