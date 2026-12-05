import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { listOrganizations } from "@/features/organizations/service";
import { AppCard } from "@/components/app-card";
import { PageHeader } from "@/components/page-header";
import { OrganizationForm } from "./organization-form";

export default async function MyOrganizationPage() {
  const user = await requireUser();
  const [organizations, current] = await Promise.all([
    listOrganizations({ activeOnly: true }),
    user.organizationId
      ? prisma.organization.findUnique({ where: { id: user.organizationId }, select: { id: true, name: true } })
      : null,
  ]);
  const options = organizations.map((o) => ({ id: o.id, name: o.name }));
  // A deactivated organization is no longer offered, but the user keeps it until they choose another.
  if (current && !options.some((o) => o.id === current.id)) options.push(current);
  return (
    <>
      <PageHeader title="หน่วยงานของฉัน" />
      <AppCard title="หน่วยงานของฉัน" icon="apartment">
        <div className="card-body">
          <p className="mb-3">
            หน่วยงานปัจจุบัน: <strong data-testid="current-organization">{current?.name ?? "ไม่ระบุ"}</strong>
          </p>
          <OrganizationForm options={options} currentId={current?.id ?? ""} />
        </div>
      </AppCard>
    </>
  );
}
