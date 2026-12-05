import { requireUser } from "@/lib/auth/current-user";
import { AppShell } from "@/components/shell/app-shell";
import { organizationName } from "@/features/organizations/service";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  // Only the display name, organization name and admin flag cross to the client; never the full User record.
  const shellUser = {
    fullName: user.fullName,
    organizationName: await organizationName(user.organizationId),
    isAdmin: user.systemRole === "ADMIN",
  };
  return <AppShell user={shellUser}>{children}</AppShell>;
}
