"use client";

import { createOrganizationAction, updateOrganizationAction } from "@/features/organizations/actions";
import { FormDialog } from "@/components/form-dialog";
import { FloatingField, FloatingSelect } from "@/components/form-fields";
import { ORG_KIND_LABEL } from "@/lib/labels";

type OrganizationRow = { id: string; name: string; kind: "COMPANY" | "CUSTOMER"; active: boolean };

/** Create (no `organization`) or edit dialog; editing also switches the organization on or off. */
export function OrganizationDialog({ organization }: { organization?: OrganizationRow }) {
  return (
    <FormDialog
      title={organization ? `แก้ไข ${organization.name}` : "เพิ่มหน่วยงาน"}
      trigger={organization ? "แก้ไข" : "เพิ่มหน่วยงาน"}
      action={organization ? updateOrganizationAction : createOrganizationAction}
      triggerIcon={organization ? "edit" : "add_business"}
      triggerVariant={organization ? "outline-primary" : "primary"}
      iconOnly={!!organization}
    >
      {(v) => (
        <>
          {organization && <input type="hidden" name="id" value={organization.id} />}
          <FloatingField id="name" label="ชื่อหน่วยงาน" required maxLength={120} defaultValue={v.name ?? organization?.name ?? ""} />
          <FloatingSelect id="kind" label="ประเภท" defaultValue={v.kind ?? organization?.kind ?? "COMPANY"}>
            <option value="COMPANY">{ORG_KIND_LABEL.COMPANY}</option>
            <option value="CUSTOMER">{ORG_KIND_LABEL.CUSTOMER}</option>
          </FloatingSelect>
          {organization && (
            <FloatingSelect id="active" label="สถานะ" defaultValue={v.active ?? (organization.active ? "true" : "false")}>
              <option value="true">ใช้งาน</option>
              <option value="false">ปิดใช้งาน (ซ่อนจากตัวเลือก ผู้ใช้เดิมยังอยู่)</option>
            </FloatingSelect>
          )}
        </>
      )}
    </FormDialog>
  );
}
