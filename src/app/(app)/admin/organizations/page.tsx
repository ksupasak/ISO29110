import { requireAdmin } from "@/lib/auth/current-user";
import { listOrganizations } from "@/features/organizations/service";
import { deleteOrganizationAction } from "@/features/organizations/actions";
import { ORG_KIND_LABEL } from "@/lib/labels";
import { AppCard } from "@/components/app-card";
import { DeleteButton } from "@/components/delete-button";
import { PageHeader } from "@/components/page-header";
import { StatusChip } from "@/components/status-badge";
import { OrganizationDialog } from "./organization-dialogs";

export default async function OrganizationsPage() {
  await requireAdmin();
  const organizations = await listOrganizations();
  return (
    <>
      <PageHeader title="หน่วยงาน">
        <OrganizationDialog />
      </PageHeader>
      <AppCard>
        <div className="table-responsive">
          <table className="table table-hover align-middle">
            <thead>
              <tr>
                <th scope="col">ชื่อ</th>
                <th scope="col">ประเภท</th>
                <th scope="col" className="text-end">จำนวนผู้ใช้</th>
                <th scope="col">สถานะ</th>
                <th scope="col" className="text-end table-actions">จัดการ</th>
              </tr>
            </thead>
            <tbody>
              {organizations.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-center text-body-secondary py-4">ยังไม่มีหน่วยงาน</td>
                </tr>
              )}
              {organizations.map((o) => (
                <tr key={o.id}>
                  <td className="fw-medium">{o.name}</td>
                  <td className="text-nowrap">{ORG_KIND_LABEL[o.kind]}</td>
                  <td className="text-end">{o.userCount}</td>
                  <td>
                    <StatusChip variant={o.active ? "success" : "secondary"}>{o.active ? "ใช้งาน" : "ปิดใช้งาน"}</StatusChip>
                  </td>
                  <td className="text-end table-actions">
                    <OrganizationDialog organization={o} />
                    <DeleteButton confirmText={`ลบหน่วยงาน ${o.name}?`} action={deleteOrganizationAction.bind(null, o.id)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AppCard>
    </>
  );
}
