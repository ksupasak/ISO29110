import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Meeting, ProjectRole, SystemRole, User } from "@prisma/client";
import { prisma } from "@/lib/db";
import { resetDb } from "./setup/db";
import { getActor } from "@/lib/authz";
import { createSession, SESSION_COOKIE } from "@/lib/auth/session";
import { createProject } from "@/features/projects/service";
import { createTask, deleteTask } from "@/features/plan/service";
import { addAttachment } from "@/features/documents/service";
import { canSeeMeeting, visibleMeetingWhere } from "@/features/meetings/visibility";
import {
  addAttendee,
  addItem,
  approveMeeting,
  createMeeting,
  createTaskFromIssue,
  deleteMeeting,
  exportMeeting,
  getMeeting,
  linkIssueToTask,
  listIssuesForTask,
  listMeetings,
  MEETING_ENTITY,
  removeAttendee,
  removeItem,
  revertMeeting,
  setSigners,
  updateAttendee,
  updateItem,
  updateMeeting,
} from "@/features/meetings/service";
import { GET as exportRoute } from "@/app/api/meetings/[id]/export/route";
import { GET as fileRoute } from "@/app/api/files/[id]/route";

const NO_MEETING = { ok: false, error: "ไม่พบการประชุม" };
const NO_ITEM = { ok: false, error: "ไม่พบรายการ" };
const NO_ATTENDEE = { ok: false, error: "ไม่พบผู้เข้าร่วม" };
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

let n = 0;
const mkUser = (systemRole: SystemRole = "USER") => {
  n += 1;
  return prisma.user.create({ data: { username: `mv${n}`, passwordHash: "x", fullName: `Vis User ${n}`, systemRole } });
};
async function join(projectId: string, user: User, roles: ProjectRole[]) {
  await prisma.projectMember.create({ data: { projectId, userId: user.id, roles, primaryRole: roles[0] } });
}
function must<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

/**
 * admin: system ADMIN (not a member); pm: the project's PM; creator: AN who creates the private meeting;
 * attendee: PR member listed as attendee; an2: AN member who is not an attendee (could manage, may not see);
 * other: PR member who is not an attendee; outsider: not a member.
 */
let admin: User, pm: User, creator: User, attendee: User, an2: User, other: User, outsider: User;
let pid: string;
let priv: Meeting;

const templates = { dir: process.env.TEMPLATES_DIR, def: process.env.TEMPLATES_DEFAULT_DIR };
let overrideRoot: string;

beforeEach(async () => {
  await resetDb();
  overrideRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mv-")));
  process.env.TEMPLATES_DIR = overrideRoot;
  process.env.TEMPLATES_DEFAULT_DIR = path.resolve("templates-default");
  admin = await mkUser("ADMIN");
  pm = await mkUser();
  creator = await mkUser();
  attendee = await mkUser();
  an2 = await mkUser();
  other = await mkUser();
  outsider = await mkUser();
  const p = must(await createProject(admin, { code: "VIS-1", name: "Vis", pmUserId: pm.id }));
  pid = p.id;
  await join(pid, creator, ["AN"]);
  await join(pid, attendee, ["PR"]);
  await join(pid, an2, ["AN"]);
  await join(pid, other, ["PR"]);
  priv = must(await createMeeting(creator, pid, { topic: "ลับ", meetingDate: d("2026-12-01"), type: "PRIVATE" }));
  must(await addAttendee(creator, priv.id, { userId: attendee.id }));
});

afterEach(() => {
  fs.rmSync(overrideRoot, { recursive: true, force: true });
  for (const [key, value] of [["TEMPLATES_DIR", templates.dir], ["TEMPLATES_DEFAULT_DIR", templates.def]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const seeing = () => [admin, pm, creator, attendee];
const blind = () => [an2, other];

describe("the rule", () => {
  test("creation records the creator and the type; default type is INTERNAL", async () => {
    expect(priv.createdById).toBe(creator.id);
    expect(priv.type).toBe("PRIVATE");
    const plain = must(await createMeeting(pm, pid, { topic: "ปกติ", meetingDate: d("2026-12-02") }));
    expect(plain.type).toBe("INTERNAL");
    expect(plain.createdById).toBe(pm.id);
  });

  test("canSeeMeeting and visibleMeetingWhere agree for every user and type", async () => {
    const ext = must(await createMeeting(pm, pid, { topic: "ลูกค้า", meetingDate: d("2026-12-02"), type: "EXTERNAL" }));
    for (const u of [admin, pm, creator, attendee, an2, other, outsider]) {
      const actor = await getActor(u, pid);
      const rows = await prisma.meeting.findMany({
        where: { projectId: pid, ...visibleMeetingWhere(actor, u) },
        select: { id: true },
      });
      for (const m of [priv, ext]) {
        const full = await prisma.meeting.findUniqueOrThrow({
          where: { id: m.id },
          select: { type: true, createdById: true, attendees: { select: { userId: true } } },
        });
        expect(rows.some((r) => r.id === m.id)).toBe(canSeeMeeting(actor, u, full));
      }
    }
    const see = async (u: User, m: Meeting) => {
      const full = await prisma.meeting.findUniqueOrThrow({
        where: { id: m.id },
        select: { type: true, createdById: true, attendees: { select: { userId: true } } },
      });
      return canSeeMeeting(await getActor(u, pid), u, full);
    };
    for (const u of seeing()) expect(await see(u, priv)).toBe(true);
    for (const u of [...blind(), outsider]) expect(await see(u, priv)).toBe(false);
    for (const u of [admin, pm, creator, attendee, an2, other]) expect(await see(u, ext)).toBe(true);
    expect(await see(outsider, ext)).toBe(false);
  });
});

describe("reads", () => {
  test("list: private absent for non-attendee members; filter by type", async () => {
    const ext = must(await createMeeting(pm, pid, { topic: "ลูกค้า", meetingDate: d("2026-12-02"), type: "EXTERNAL" }));
    for (const u of seeing()) expect((await listMeetings(u, pid)).map((m) => m.code).sort()).toEqual([priv.code, ext.code].sort());
    for (const u of blind()) expect((await listMeetings(u, pid)).map((m) => m.code)).toEqual([ext.code]);
    expect((await listMeetings(pm, pid, { type: "PRIVATE" })).map((m) => m.code)).toEqual([priv.code]);
    expect((await listMeetings(pm, pid, { type: "EXTERNAL" })).map((m) => m.code)).toEqual([ext.code]);
    expect(await listMeetings(an2, pid, { type: "PRIVATE" })).toEqual([]);
    expect((await listMeetings(pm, pid))[0]).toHaveProperty("type");
  });

  test("record page: null for those who may not see it", async () => {
    for (const u of seeing()) expect((await getMeeting(u, pid, priv.code))?.id).toBe(priv.id);
    for (const u of blind()) expect(await getMeeting(u, pid, priv.code)).toBeNull();
  });

  test("export service and route: not found", async () => {
    for (const u of blind()) expect(await exportMeeting(u, priv.id)).toEqual(NO_MEETING);
    expect((await exportMeeting(attendee, priv.id)).ok).toBe(true);
    const get = async (u: User) =>
      exportRoute(
        new Request(`http://localhost/api/meetings/${priv.id}/export`, {
          headers: { cookie: `${SESSION_COOKIE}=${(await createSession(u.id)).token}` },
        }),
        { params: Promise.resolve({ id: priv.id }) },
      );
    for (const u of blind()) {
      const res = await get(u);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    }
    expect((await get(attendee)).status).toBe(200);
  });

  test("attachment download, including the frozen approved docx: 404", async () => {
    const att = must(
      await addAttachment(creator, pid, {
        entityType: MEETING_ENTITY,
        entityId: priv.id,
        kind: "SIGNED",
        fileName: "signed.pdf",
        mime: "application/pdf",
        data: Buffer.from("pdf"),
      }),
    );
    const approved = must(await approveMeeting(pm, priv.id));
    const get = async (u: User, id: string) =>
      fileRoute(
        new Request(`http://localhost/api/files/${id}`, {
          headers: { cookie: `${SESSION_COOKIE}=${(await createSession(u.id)).token}` },
        }),
        { params: Promise.resolve({ id }) },
      );
    for (const id of [att.id, approved.approvedFileId!]) {
      for (const u of blind()) {
        const res = await get(u, id);
        expect(res.status).toBe(404);
        expect(await res.text()).toBe("");
      }
      for (const u of seeing()) expect((await get(u, id)).status).toBe(200);
    }
  });

  test("addAttachment to a meeting one may not see: not found", async () => {
    const file = { entityType: MEETING_ENTITY, entityId: priv.id, kind: "SIGNED" as const, fileName: "a.pdf", mime: "application/pdf", data: Buffer.from("x") };
    for (const u of blind()) expect(await addAttachment(u, pid, file)).toEqual(NO_MEETING);
    expect((await addAttachment(attendee, pid, file)).ok).toBe(true);
  });

  test("task panel: issues of invisible meetings are omitted", async () => {
    const t = must(await createTask(pm, pid, { title: "งาน" }));
    const pub = must(await createMeeting(pm, pid, { topic: "เปิด", meetingDate: d("2026-12-02") }));
    must(await addItem(creator, priv.id, { kind: "OPEN_ISSUE", text: "ลับ", taskId: t.id }));
    must(await addItem(pm, pub.id, { kind: "OPEN_ISSUE", text: "เปิด", taskId: t.id }));
    for (const u of seeing()) expect((await listIssuesForTask(u, t.id)).map((i) => i.text).sort()).toEqual(["ลับ", "เปิด"].sort());
    for (const u of blind()) expect(await listIssuesForTask(u, t.id)).toEqual([{ meetingCode: pub.code, text: "เปิด" }]);
    expect(await listIssuesForTask(outsider, t.id)).toEqual([]);
  });

  test("previous meeting and carried-from of an invisible meeting are hidden on a visible record", async () => {
    const it = must(await addItem(creator, priv.id, { kind: "OPEN_ISSUE", text: "ยกไป" }));
    const next = must(await createMeeting(pm, pid, { topic: "ถัดไป", meetingDate: d("2026-12-08"), previousId: priv.id }));
    const asPm = await getMeeting(pm, pid, next.code);
    expect(asPm?.previous?.code).toBe(priv.code);
    expect(asPm?.previousHidden).toBe(false);
    expect(asPm?.items[0].carriedFrom).toEqual({ itemId: it.id, meetingCode: priv.code });
    const asOther = await getMeeting(other, pid, next.code);
    expect(asOther?.previous).toBeNull();
    expect(asOther?.previousHidden).toBe(true);
    expect(asOther?.items[0].carriedFrom).toEqual({ itemId: it.id, meetingCode: null });
  });
});

describe("previous meeting and carry-forward", () => {
  test("create and update cannot point at an invisible meeting; nothing is carried", async () => {
    must(await addItem(creator, priv.id, { kind: "OPEN_ISSUE", text: "ลับ" }));
    const refused = { ok: false, error: "ไม่พบรายการที่เลือกในโครงการนี้" };
    expect(await createMeeting(an2, pid, { topic: "x", meetingDate: d("2026-12-08"), previousId: priv.id })).toEqual(refused);
    expect(await prisma.meeting.count()).toBe(1);
    const mine = must(await createMeeting(an2, pid, { topic: "x", meetingDate: d("2026-12-08") }));
    expect(await updateMeeting(an2, mine.id, { previousId: priv.id })).toEqual(refused);
    // a visible user may
    const ok = must(await createMeeting(creator, pid, { topic: "y", meetingDate: d("2026-12-09"), previousId: priv.id }));
    expect(await prisma.meetingItem.count({ where: { meetingId: ok.id } })).toBe(1);
  });

  test("an unchanged hidden previous meeting does not block saving the record", async () => {
    const next = must(await createMeeting(pm, pid, { topic: "ถัดไป", meetingDate: d("2026-12-08"), previousId: priv.id }));
    expect((await updateMeeting(an2, next.id, { previousId: priv.id, previousNote: "หมายเหตุ" })).ok).toBe(true);
  });
});

describe("every mutation by id: answered as a missing meeting", () => {
  test("header, delete, attendees, items, links, tasks, signers, approve, revert", async () => {
    const a = (await prisma.meetingAttendee.findFirstOrThrow({ where: { meetingId: priv.id } })).id;
    const it = must(await addItem(creator, priv.id, { kind: "OPEN_ISSUE", text: "ลับ" }));
    const t = must(await createTask(pm, pid, { title: "งาน" }));
    for (const u of blind()) {
      expect(await updateMeeting(u, priv.id, { topic: "x" })).toEqual(NO_MEETING);
      expect(await deleteMeeting(u, priv.id)).toEqual(NO_MEETING);
      expect(await addAttendee(u, priv.id, { fullName: "x" })).toEqual(NO_MEETING);
      expect(await updateAttendee(u, a, { fullName: "x" })).toEqual(NO_ATTENDEE);
      expect(await removeAttendee(u, a)).toEqual(NO_ATTENDEE);
      expect(await addItem(u, priv.id, { kind: "AGREEMENT", text: "x" })).toEqual(NO_MEETING);
      expect(await updateItem(u, it.id, { text: "x" })).toEqual(NO_ITEM);
      expect(await removeItem(u, it.id)).toEqual(NO_ITEM);
      expect(await linkIssueToTask(u, it.id, t.id)).toEqual(NO_ITEM);
      expect(await createTaskFromIssue(u, it.id, { title: "x" })).toEqual(NO_ITEM);
      expect(await setSigners(u, priv.id, { signer1Id: a, signer2Id: null })).toEqual(NO_MEETING);
      expect(await approveMeeting(u, priv.id)).toEqual(NO_MEETING);
      expect(await revertMeeting(u, priv.id)).toEqual(NO_MEETING);
    }
    const stored = await prisma.meeting.findUniqueOrThrow({ where: { id: priv.id }, include: { items: true, attendees: true } });
    expect(stored.topic).toBe("ลับ");
    expect(stored.items.map((i) => i.text)).toEqual(["ลับ"]);
    expect(stored.items[0].taskId).toBeNull();
    expect(stored.attendees).toHaveLength(1);
    expect(stored.signer1Id).toBeNull();
    // and the ones who see it may work on it
    expect((await updateMeeting(creator, priv.id, { topic: "ลับมาก" })).ok).toBe(true);
    expect((await linkIssueToTask(creator, it.id, t.id)).ok).toBe(true);
  });

  test("delete refusal does not name a meeting the caller may not see", async () => {
    const pub = must(await createMeeting(pm, pid, { topic: "เปิด", meetingDate: d("2026-11-01") }));
    must(await updateMeeting(creator, priv.id, { previousId: pub.id }));
    expect(await deleteMeeting(an2, pub.id)).toEqual({ ok: false, error: "ลบไม่ได้: ถูกอ้างจาก การประชุมที่คุณไม่มีสิทธิ์ดู" });
    expect(await deleteMeeting(pm, pub.id)).toEqual({ ok: false, error: `ลบไม่ได้: ถูกอ้างจาก ${priv.code}` });
  });

  test("deleteTask names a meeting only to someone who can see it", async () => {
    const t = must(await createTask(pm, pid, { title: "งาน" }));
    must(await addItem(creator, priv.id, { kind: "OPEN_ISSUE", text: "ลับ", taskId: t.id }));
    // plan.manage is PM (sees all) or ADMIN (sees all): both are told the code.
    expect(await deleteTask(pm, t.id)).toEqual({ ok: false, error: `ลบไม่ได้: ถูกอ้างจาก ${priv.code}` });
    expect(await deleteTask(admin, t.id)).toEqual({ ok: false, error: `ลบไม่ได้: ถูกอ้างจาก ${priv.code}` });
  });
});

describe("changing the type", () => {
  test("the creator who is not an attendee keeps access after making it private", async () => {
    const m = must(await createMeeting(creator, pid, { topic: "เดิม", meetingDate: d("2026-12-03") }));
    must(await updateMeeting(creator, m.id, { type: "PRIVATE" }));
    expect((await getMeeting(creator, pid, m.code))?.type).toBe("PRIVATE");
    expect(await getMeeting(an2, pid, m.code)).toBeNull();
  });

  test("an editor who would lose access is refused; a meeting without creator adopts the editor as creator", async () => {
    const pms = must(await createMeeting(pm, pid, { topic: "ของ PM", meetingDate: d("2026-12-03") }));
    expect(await updateMeeting(an2, pms.id, { type: "PRIVATE" })).toEqual({
      ok: false,
      error: "ตั้งเป็นการประชุมส่วนตัวไม่ได้ เพราะคุณจะไม่เห็นการประชุมนี้ เพิ่มตัวเองเป็นผู้เข้าร่วมก่อน",
    });
    must(await addAttendee(an2, pms.id, { userId: an2.id }));
    expect((await updateMeeting(an2, pms.id, { type: "PRIVATE" })).ok).toBe(true);

    const legacy = must(await createMeeting(pm, pid, { topic: "เก่า", meetingDate: d("2026-12-04") }));
    await prisma.meeting.update({ where: { id: legacy.id }, data: { createdById: null } });
    must(await updateMeeting(an2, legacy.id, { type: "PRIVATE" }));
    expect((await prisma.meeting.findUniqueOrThrow({ where: { id: legacy.id } })).createdById).toBe(an2.id);
    expect((await getMeeting(an2, pid, legacy.code))?.id).toBe(legacy.id);
  });

  test("a pre-existing private meeting without creator is seen by PM and ADMIN, not by other members", async () => {
    const legacy = must(await createMeeting(pm, pid, { topic: "เก่า", meetingDate: d("2026-12-04") }));
    await prisma.meeting.update({ where: { id: legacy.id }, data: { createdById: null, type: "PRIVATE" } });
    for (const u of [pm, admin]) expect((await getMeeting(u, pid, legacy.code))?.id).toBe(legacy.id);
    for (const u of [creator, attendee, an2, other]) expect(await getMeeting(u, pid, legacy.code)).toBeNull();
  });

  test("type must be one of the three", async () => {
    const r = await updateMeeting(pm, priv.id, { type: "SECRET" as never });
    expect(r.ok).toBe(false);
  });
});
