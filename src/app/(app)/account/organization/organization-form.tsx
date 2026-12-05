"use client";

import { useActionState } from "react";
import { setOwnOrganizationAction } from "@/features/organizations/actions";
import type { FormState } from "@/lib/form";
import { FloatingSelect } from "@/components/form-fields";

export function OrganizationForm({ options, currentId }: { options: { id: string; name: string }[]; currentId: string }) {
  const [state, action, pending] = useActionState(setOwnOrganizationAction, {} as FormState);
  return (
    <form action={action} className="d-grid gap-3" style={{ maxWidth: "28rem" }}>
      <FloatingSelect key={currentId} id="organizationId" label="หน่วยงาน" defaultValue={state.values?.organizationId ?? currentId}>
        <option value="">ไม่ระบุ</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </FloatingSelect>
      {state.error && <p role="alert" className="alert alert-danger py-2 small mb-0">{state.error}</p>}
      {state.ok && <p role="status" className="alert alert-success py-2 small mb-0">บันทึกหน่วยงานแล้ว</p>}
      <div>
        <button type="submit" disabled={pending} className="btn btn-primary">บันทึก</button>
      </div>
    </form>
  );
}
