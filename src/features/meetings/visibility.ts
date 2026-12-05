import type { MeetingType, Prisma, User } from "@prisma/client";
import { can, type Actor } from "@/lib/authz";

/** Shown in place of a meeting the viewer may not see (e.g. in a "used by" message). */
export const HIDDEN_MEETING = "การประชุมที่คุณไม่มีสิทธิ์ดู";

type Viewer = Pick<User, "id" | "systemRole">;

/** ADMIN and the project's PMs see every meeting of a project they can view. */
function seesAll(actor: Actor, user: Viewer): boolean {
  return user.systemRole === "ADMIN" || (actor.roles?.includes("PM") ?? false);
}

/**
 * The one visibility rule for meetings. Every meeting needs `project.view`; a PRIVATE meeting is further limited to
 * ADMIN, the project's PMs, its creator and its attendees (linked by user). Callers answer an invisible meeting
 * exactly as a missing one.
 */
export function canSeeMeeting(
  actor: Actor,
  user: Viewer,
  m: { type: MeetingType; createdById: string | null; attendees: { userId: string | null }[] },
): boolean {
  if (!can(actor, "project.view")) return false;
  if (m.type !== "PRIVATE" || seesAll(actor, user)) return true;
  return m.createdById === user.id || m.attendees.some((a) => a.userId === user.id);
}

/** `canSeeMeeting` as a query filter, for meetings of the actor's project. */
export function visibleMeetingWhere(actor: Actor, user: Viewer): Prisma.MeetingWhereInput {
  if (!can(actor, "project.view")) return { id: { in: [] } };
  if (seesAll(actor, user)) return {};
  return {
    OR: [{ type: { not: "PRIVATE" } }, { createdById: user.id }, { attendees: { some: { userId: user.id } } }],
  };
}

/** The fields `canSeeMeeting` reads, for a Prisma `select`. */
export const VISIBILITY_SELECT = {
  type: true,
  createdById: true,
  attendees: { select: { userId: true } },
} as const satisfies Prisma.MeetingSelect;

export const CODE_AND_VISIBILITY = { code: true, ...VISIBILITY_SELECT } as const satisfies Prisma.MeetingSelect;

/** Meeting codes for a message (e.g. "used by"): those the caller may not see become `HIDDEN_MEETING`. Deduplicated. */
export function meetingCodesFor(
  actor: Actor,
  user: Viewer,
  meetings: { code: string; type: MeetingType; createdById: string | null; attendees: { userId: string | null }[] }[],
): string[] {
  return [...new Set(meetings.map((m) => (canSeeMeeting(actor, user, m) ? m.code : HIDDEN_MEETING)))];
}
