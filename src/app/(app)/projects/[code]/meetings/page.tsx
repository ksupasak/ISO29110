import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/current-user";
import { can, getActor } from "@/lib/authz";
import { formatThaiDate } from "@/lib/dates";
import { MEETING_TYPE_LABEL } from "@/lib/labels";
import { getProjectByCode } from "@/features/projects/service";
import { MEETING_TYPES, listMeetings } from "@/features/meetings/service";
import { AppCard } from "@/components/app-card";
import { MeetingStatusBadge, MeetingTypeBadge } from "@/components/status-badge";
import { CreateMeetingDialog } from "./meeting-dialogs";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function MeetingsPage({ params, searchParams }: PageProps<"/projects/[code]/meetings">) {
  const user = await requireUser();
  const { code } = await params;
  const project = await getProjectByCode(user, code);
  if (!project) notFound();

  const typeParam = one((await searchParams).type);
  const type = MEETING_TYPES.find((t) => t === typeParam);
  const canManage = can(await getActor(user, project.id), "meeting.manage");
  // Only meetings the user may see; the unfiltered list also feeds the previous-meeting choices.
  const all = await listMeetings(user, project.id);
  const meetings = type ? all.filter((m) => m.type === type) : all;
  const base = `/projects/${project.code}/meetings`;

  return (
    <AppCard
      title="การประชุม"
      icon="groups"
      actions={
        canManage && (
          <CreateMeetingDialog
            projectId={project.id}
            projectCode={project.code}
            meetings={all.map((m) => ({ id: m.id, label: `${m.code} ${m.topic} (${formatThaiDate(m.meetingDate)})` }))}
          />
        )
      }
    >
      {/* Keyed by the applied filter: a client-side navigation (e.g. ล้างตัวกรอง) must reset the uncontrolled select. */}
      <form key={type ?? ""} method="get" className="card-body border-bottom row g-2 align-items-end">
        <div className="col-8 col-md-4">
          <label htmlFor="f-type" className="form-label small text-body-secondary mb-1">ประเภทการประชุม</label>
          <select id="f-type" name="type" className="form-select form-select-sm" defaultValue={type ?? ""}>
            <option value="">ทั้งหมด</option>
            {MEETING_TYPES.map((t) => <option key={t} value={t}>{MEETING_TYPE_LABEL[t]}</option>)}
          </select>
        </div>
        <div className="col-4 col-md-3 d-flex gap-2">
          <button type="submit" className="btn btn-outline-primary btn-sm">กรอง</button>
          {type && <Link href={base} className="btn btn-link btn-sm">ล้างตัวกรอง</Link>}
        </div>
      </form>
      <div className="table-responsive">
        <table className="table table-hover align-middle">
          <thead>
            <tr>
              <th scope="col">เลขที่</th>
              <th scope="col" className="text-nowrap">วันที่</th>
              <th scope="col">หัวข้อ</th>
              <th scope="col">ประเภท</th>
              <th scope="col">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {meetings.length === 0 && (
              <tr><td colSpan={5} className="text-center text-body-secondary py-4">{type ? "ไม่พบการประชุมตามตัวกรอง" : "ยังไม่มีการประชุม"}</td></tr>
            )}
            {meetings.map((m) => (
              <tr key={m.id}>
                <td className="fw-medium text-nowrap">
                  <Link href={`${base}/${m.code}`}>{m.code}</Link>
                </td>
                <td className="text-nowrap">{formatThaiDate(m.meetingDate)}</td>
                <td>{m.topic}</td>
                <td><MeetingTypeBadge type={m.type} /></td>
                <td><MeetingStatusBadge status={m.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppCard>
  );
}
