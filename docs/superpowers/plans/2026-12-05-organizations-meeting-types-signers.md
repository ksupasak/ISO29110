# Organizations, Meeting Types, Signers and ESM Logo — Design and Plan

**Goal:** Users belong to an organization (the company or a customer) and lists sort by it; meetings carry a type (internal, external, private) where private limits who can see them; the meeting record docx names two signers chosen from the attendees and shows the ESM logo.

**User decisions (2026-12-05):** private = restricted visibility; logo is generated (files already in `public/brand/`), company name in the header is `ESM`.

**Approach:** extend the existing models and the tagged WP07 template (docxtemplater). Rejected: a free-text organization field on User (cannot sort or group reliably, typos split one company in two); choosing signers in a dialog at download time (an approved, frozen docx must carry the same signers as the record, so they are stored on the meeting).

## Global Constraints

- Next.js 16.4.6: read the relevant guide in `node_modules/next/dist/docs/` before writing code; `params`/`searchParams` are Promises.
- Layering as in the codebase: services in `src/features/<area>/service.ts` (no `next/*`, return `ActionResult` via `ok`/`fail`), thin server actions, permission checks through `src/lib/authz.ts`. All UI text and user-facing errors in Thai.
- Schema changes go through one Prisma migration per task (`npx prisma migrate dev --name <name>`); it may be applied to the dev DB `esm` (never reset it). Existing rows must stay valid: new columns are nullable or have defaults.
- Every meeting mutation keeps using `lockDraftMeeting(tx, meetingId)` and stays refused on APPROVED.
- No new npm dependency.
- Commit trailer: `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A PRIVATE meeting must not leak to a project member who may not see it — through the list, the record page, the export route, attachment download (`/api/files/[id]`), the task page's "ประเด็นประชุมต้นทาง" panel, the previous-meeting select, carry-forward at creation, or any server action called with its id. Each path gets a test.
2. Changing a meeting's type to PRIVATE when the editor would lose access (an AN who is not an attendee) — the editor keeps access as creator; existing meetings (no creator) stay visible to PM and ADMIN.
3. A signer who is later removed from the attendees, or marked absent → the signer slot is cleared, not left pointing at a deleted row.
4. An organization that is deleted or deactivated while users reference it → delete is refused with the count; deactivation hides it from pickers but keeps it on existing users.
5. Users without an organization sort last and show `-`; sorting is by organization name then full name, Thai collation (`localeCompare(…, "th")`).
6. An admin's override WP07 template that lacks the new tags → export answers with the existing Thai "template ขาด tag" message naming them (no silent blank), and `/admin/templates` reports it.

---

## Task 1: Organizations

**Schema**
- `enum OrgKind { COMPANY CUSTOMER }`
- `model Organization { id, name String @unique, kind OrgKind @default(COMPANY), active Boolean @default(true), createdAt, updatedAt, users User[] }`
- `User.organizationId String?` → `Organization` (`onDelete: SetNull`), indexed.
- The migration inserts one row `ESM` / `COMPANY` so the picker is never empty.

**Service — `src/features/organizations/service.ts`**
```ts
export type OrganizationView = { id: string; name: string; kind: OrgKind; active: boolean; userCount: number };
export async function listOrganizations(opts?: { activeOnly?: boolean }): Promise<OrganizationView[]>;   // sorted by kind (COMPANY first) then name, "th"
export async function createOrganization(user: User, input: { name: string; kind: OrgKind }): Promise<ActionResult<Organization>>;
export async function updateOrganization(user: User, id: string, input: { name: string; kind: OrgKind; active: boolean }): Promise<ActionResult<Organization>>;
export async function deleteOrganization(user: User, id: string): Promise<ActionResult<null>>;            // refused when users reference it: "ลบไม่ได้ มีผู้ใช้ n คนอยู่ในหน่วยงานนี้"
export async function setOwnOrganization(user: User, organizationId: string | null): Promise<ActionResult<null>>;  // any signed-in user; target must be active
export function compareByOrganization<T extends { organizationName: string | null; fullName: string }>(a: T, b: T): number;  // org name, nulls last, then fullName
```
- Create/update/delete: ADMIN only. Name trimmed, 1–120 chars, unique case-insensitively (`ชื่อหน่วยงานนี้มีอยู่แล้ว`).
- Labels in `src/lib/labels.ts`: `ORG_KIND_LABEL = { COMPANY: "บริษัท", CUSTOMER: "ลูกค้า" }`.

**Users and members**
- `users` service: create/update accept `organizationId` (admin sets it); user views carry `organizationId`, `organizationName`. `/admin/users` gets a "หน่วยงาน" column and select, and is sorted with `compareByOrganization`.
- `listMembers` returns `organizationName`; the project members list shows it and sorts with `compareByOrganization`. Every member picker built from it (task assignee, attendee, issue owner, plan filter) lists options in that order, labelled `ชื่อ — หน่วยงาน` when the member has one.
- Adding a member as a meeting attendee pre-fills the attendee's `organization` text with the user's organization name (still editable; existing attendee rows unchanged).

**Screens**
- `/admin/organizations` (ADMIN, in the admin nav as "หน่วยงาน"): table (ชื่อ, ประเภท, จำนวนผู้ใช้, สถานะ) with create / edit / delete dialogs in the style of `/admin/users`.
- `/account/organization` (any user; link next to "เปลี่ยนรหัสผ่าน" in the user menu, label "หน่วยงานของฉัน"): a select of active organizations plus "ไม่ระบุ", and the current value. The user menu shows the organization under the name.

**Tests — `tests/organizations.test.ts`**: CRUD permission (non-admin refused), duplicate name (case-insensitive), delete refused with users, deactivated org not selectable by `setOwnOrganization` but kept on existing users, `compareByOrganization` order (two orgs, one user without org last, Thai names), `listMembers` order, attendee pre-fill.

**Commit:** `feat(orgs): organizations, user organization and organization ordering`

---

## Task 2: Meeting type, private visibility, signers

**Schema**
- `enum MeetingType { INTERNAL EXTERNAL PRIVATE }`; `Meeting.type MeetingType @default(INTERNAL)`.
- `Meeting.createdById String?` → `User` (`SetNull`); set at creation.
- `Meeting.signer1Id String?`, `Meeting.signer2Id String?` → `MeetingAttendee` (`onDelete: SetNull`).

**Visibility rule — one function, used everywhere**
```ts
// src/features/meetings/visibility.ts
export function canSeeMeeting(actor: Actor, user: User, m: { type: MeetingType; createdById: string | null; attendees: { userId: string | null }[] }): boolean;
export function visibleMeetingWhere(actor: Actor, user: User): Prisma.MeetingWhereInput;   // same rule as a query filter
```
- Not PRIVATE: as today (`project.view`).
- PRIVATE: system ADMIN, project members with role PM, the creator, and users who are attendees of that meeting. Everyone else gets exactly what a non-existent meeting gives (null / 404 / "ไม่พบการประชุม"), never a "no permission" answer.
- Apply in: `listMeetings`, `getMeeting`, `exportMeeting` + export route, every mutation (resolve the meeting through the visibility check before the permission check), `linkIssueToTask`, `createTaskFromIssue`, `listIssuesForTask` (signature becomes `listIssuesForTask(user, taskId)`; issues of invisible meetings are omitted), the previous-meeting options and `previousId` validation in create/update, carry-forward, attachments of entity `meeting` in `addAttachment` and in `/api/files/[id]` (including the frozen approved docx). `deleteTask`'s "used by meetings" message may name the code only for meetings the caller can see; otherwise it says `การประชุมที่คุณไม่มีสิทธิ์ดู`.

**Type in the UI**
- Labels: `MEETING_TYPE_LABEL = { INTERNAL: "ภายใน", EXTERNAL: "ภายนอก (กับลูกค้า)", PRIVATE: "ส่วนตัว (จำกัดผู้เห็น)" }`.
- Create dialog and the header-fields dialog get a "ประเภทการประชุม" select (default ภายใน) with a help line under ส่วนตัว: `เห็นได้เฉพาะผู้เข้าร่วม ผู้จัดการโครงการ ผู้สร้าง และผู้ดูแลระบบ`.
- Meeting list: a type badge column and a type filter (`?type=`); a lock icon on private rows. Record page header shows the badge.

**Signers**
- Service: `setSigners(user, meetingId, { signer1Id: string | null; signer2Id: string | null }): Promise<ActionResult<null>>` — `meeting.manage`, draft only, both must be attendees of this meeting with `present = true`, and different from each other (`ผู้ลงนามทั้งสองต้องเป็นคนละคน`).
- `removeAttendee`, and `updateAttendee` setting `present` to false, clear a signer slot that points at that attendee (same transaction).
- Record page: card "ผู้ลงนาม" with two selects listing present attendees (`ชื่อ — ตำแหน่ง`), "ผู้ลงนามคนที่ 1" and "ผู้ลงนามคนที่ 2", read-only when approved. `getMeeting` returns `signer1`, `signer2` (`{ id, fullName, position, organization, projectRole } | null`).

**Tests** (extend `tests/meetings.test.ts`, new `tests/meeting-visibility.test.ts`): each Review Focus 1 path with four users (PM, creator AN, attendee member, non-attendee member, plus ADMIN); type change keeps creator access; pre-existing meeting without creator; signer validation (not attendee, absent, same person, approved meeting); signer cleared on attendee removal and on marking absent; list filter by type.

**Commit:** `feat(meetings): meeting type with private visibility, and signers`

---

## Task 3: WP07 template — logo, type, signers

**Template** `templates-default/02_…/05_WP07_Meeting Record/WP07_meeting_record.docx` (edit the docx XML; keep fonts, table layout and existing tags):
- Page header: replace the `[LOGO]` placeholder with the image `public/brand/esm-logo.png` (embedded in the docx as `word/media/…`, with its relationship in `word/_rels/header1.xml.rels` and the png content type), sized to fit the cell (about 3.2 cm wide, aspect ratio kept); replace `ชื่อบริษัท / Company Name` with `ESM`.
- Header table: add a row `ประเภทการประชุม` | `{meetingType}` (use the free cell beside it for nothing — span or leave empty consistently with the table's style).
- Signature block: left block heading `ลงชื่อ{signer1Title}`, name line `( {signer1Name} )`, position line `ตำแหน่ง : {signer1Position}`; right block the same with `signer2…`.
- The untagged copy used by the wp-audio skill (`.claude/skills/wp-audio/templates/WP07_meeting_record.docx`) gets the same logo and `ESM` header, nothing else.

**Data** (`src/features/meetings/wp07.ts`, registry tag list):
- `meetingType` = `MEETING_TYPE_LABEL` short form: `ภายใน` / `ภายนอก` / `ส่วนตัว`.
- No signer chosen → today's output: `signer1Title` = `ผู้แทนลูกค้า (Customer)`, `signer2Title` = `ผู้จัดการโครงการ (Project Manager)`, name = the dotted line `......................................................`, position = `ผู้แทนผู้ใช้งานหลัก (Customer)` / `ผู้จัดการโครงการ (Project Manager)`.
- Signer chosen → title = ` ` + (`projectRole` ?? `position` ?? `ผู้ลงนาม`) prefixed so the heading reads `ลงชื่อ<title>` naturally (e.g. `ลงชื่อผู้จัดการโครงการ`), name = attendee `fullName`, position = `position` joined with `organization` by ` — ` (parts that exist).
- The blank-filled template download keeps working (new tags get blank-form values: type empty, signers as "no signer chosen").

**App icon:** `src/app/icon.svg` = `public/brand/esm-icon.svg`; the sidebar brand mark and the login page use `public/brand/esm-icon.svg` in place of the current generic icon (same size).

**Tests:** `tests/wp07.test.ts` — data for each meeting type; signers chosen / not chosen / one chosen; `tests/docfill` or export-route test — the filled docx still contains the header image part and relationship, and `ESM`; template check passes for the new default template and reports the three kinds of new tags missing for a copy of the old template. e2e (`e2e/release2b.spec.ts` or new spec): create an external meeting, add two attendees, pick both as signers, download — the docx text contains both names and `ภายนอก`; a private meeting is absent from the list for a non-attendee member and its URL gives the not-found page.

**Docs:** README sections for meetings and templates (types, private rule, signers, logo files in `public/brand/`, new tags `{meetingType}`, `{signer1Title}`, `{signer1Name}`, `{signer1Position}`, `{signer2…}`); a line that an existing override WP07 template must add the new tags.

**Verification (each task):** `npm test`, `npm run lint`, `npx tsc --noEmit`, `NEXT_DIST_DIR=.next-e2e npm run build`, `npm run test:e2e`. Task 3 also renders the exported docx to PDF with LibreOffice and looks at the page (logo placement, signature block).

**Commit:** `feat(docgen): ESM logo, meeting type and signers in the WP07 template`
