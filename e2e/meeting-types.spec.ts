import { expect, test, type Page } from "@playwright/test";
import PizZip from "pizzip";

const PROJECT = "MTG-TYPES";
const PASSWORD = "mtypes-Password-1";
const USERS = {
  pm: { username: "mt-pm", fullName: "ประภา ผู้จัดการ", roles: ["PM"] },
  an: { username: "mt-an", fullName: "อนันต์ นักวิเคราะห์", roles: ["AN"] },
  dev: { username: "mt-dev", fullName: "ดวงใจ โปรแกรมเมอร์", roles: ["PR"] },
} as const;
const CUSTOMER = "คุณลูกค้า ทดสอบ";

/** Users and the project are seeded through the services; everything under test is driven in the browser. */
test.beforeAll(async () => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const { prisma } = await import("../src/lib/db");
  const { createUser } = await import("../src/features/users/service");
  const { createProject } = await import("../src/features/projects/service");
  const { addMember } = await import("../src/features/members/service");
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: "admin" } });
  const ids: Record<string, string> = {};
  for (const [key, u] of Object.entries(USERS)) {
    const r = await createUser(admin, { username: u.username, fullName: u.fullName, password: PASSWORD, systemRole: "USER" });
    if (!r.ok) throw new Error(r.error);
    ids[key] = r.data.id;
  }
  const project = await createProject(admin, { code: PROJECT, name: "โครงการประเภทการประชุม", pmUserId: ids.pm });
  if (!project.ok) throw new Error(project.error);
  for (const key of ["an", "dev"] as const) {
    const r = await addMember(admin, project.data.id, { userId: ids[key], roles: [...USERS[key].roles], primaryRole: USERS[key].roles[0] });
    if (!r.ok) throw new Error(r.error);
  }
  await prisma.$disconnect();
});

async function login(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("ชื่อผู้ใช้").fill(username);
  await page.getByLabel("รหัสผ่าน").fill(PASSWORD);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  await expect(page).toHaveURL(/\/$/);
}

const docText = (buf: Buffer) =>
  [...new PizZip(buf).file("word/document.xml")!.asText().matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");

test("external meeting with two signers in the docx; a private meeting hidden from a non-attendee member", async ({ page }) => {
  const base = `/projects/${PROJECT}/meetings`;
  const dialog = page.getByRole("dialog");
  await login(page, USERS.pm.username);

  // 1. an external meeting
  await page.goto(base);
  await page.getByRole("button", { name: "สร้างการประชุม" }).click();
  await dialog.getByLabel("หัวข้อ").fill("ประชุมกับลูกค้า");
  await dialog.getByLabel("วันที่").fill("2026-12-10");
  await dialog.getByLabel("ประเภทการประชุม").selectOption({ label: "ภายนอก (กับลูกค้า)" });
  await dialog.getByRole("button", { name: "สร้าง" }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/MR-2569-01$`));
  await expect(page.getByText("ภายนอก", { exact: true })).toBeVisible();

  // 2. two attendees: a member and a customer typed in
  await page.getByRole("button", { name: "เพิ่มผู้เข้าร่วม" }).click();
  await dialog.getByLabel("สมาชิกโครงการ").selectOption({ label: USERS.an.fullName });
  await dialog.getByRole("button", { name: "บันทึก" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "เพิ่มผู้เข้าร่วม" }).click();
  await dialog.getByLabel("ชื่อ-สกุล").fill(CUSTOMER);
  await dialog.getByLabel("ตำแหน่ง").fill("ผู้อำนวยการฝ่ายไอที");
  await dialog.getByLabel("หน่วยงาน").fill("บริษัท ลูกค้า จำกัด");
  await dialog.getByRole("button", { name: "บันทึก" }).click();
  await expect(dialog).toBeHidden();

  // 3. both as signers
  await page.getByRole("button", { name: "เลือกผู้ลงนาม" }).click();
  await dialog.getByLabel("ผู้ลงนามคนที่ 1").selectOption({ label: `${CUSTOMER} — ผู้อำนวยการฝ่ายไอที` });
  await dialog.getByLabel("ผู้ลงนามคนที่ 2").selectOption({ label: USERS.an.fullName });
  await dialog.getByRole("button", { name: "บันทึก" }).click();
  await expect(dialog).toBeHidden();

  // 4. the docx carries both names and the type
  const href = await page.getByRole("link", { name: "ส่งออก docx" }).getAttribute("href");
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  const text = docText(Buffer.from(await res.body()));
  expect(text).toContain(`( ${CUSTOMER} )`);
  expect(text).toContain(`( ${USERS.an.fullName} )`);
  expect(text).toContain("ตำแหน่ง : ผู้อำนวยการฝ่ายไอที — บริษัท ลูกค้า จำกัด");
  expect(text).toContain("ภายนอก");

  // 5. a private meeting with the analyst only
  await page.goto(base);
  await page.getByRole("button", { name: "สร้างการประชุม" }).click();
  await dialog.getByLabel("หัวข้อ").fill("ประชุมลับ");
  await dialog.getByLabel("วันที่").fill("2026-12-11");
  await dialog.getByLabel("ประเภทการประชุม").selectOption({ label: "ส่วนตัว (จำกัดผู้เห็น)" });
  await expect(dialog.getByText("เห็นได้เฉพาะผู้เข้าร่วม ผู้จัดการโครงการ ผู้สร้าง และผู้ดูแลระบบ")).toBeVisible();
  await dialog.getByRole("button", { name: "สร้าง" }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/MR-2569-02$`));
  await page.getByRole("button", { name: "เพิ่มผู้เข้าร่วม" }).click();
  await dialog.getByLabel("สมาชิกโครงการ").selectOption({ label: USERS.an.fullName });
  await dialog.getByRole("button", { name: "บันทึก" }).click();
  await expect(dialog).toBeHidden();

  // the list filters by type
  await page.goto(`${base}?type=PRIVATE`);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.getByRole("row", { name: /MR-2569-02/ })).toContainText("ส่วนตัว");

  // 6. the attendee sees it; a member who is not an attendee does not
  await login(page, USERS.an.username);
  await page.goto(base);
  await expect(page.getByRole("link", { name: "MR-2569-02" })).toBeVisible();

  await login(page, USERS.dev.username);
  await page.goto(base);
  await expect(page.getByRole("link", { name: "MR-2569-01" })).toBeVisible();
  await expect(page.getByRole("link", { name: "MR-2569-02" })).toHaveCount(0);
  await page.goto(`${base}/MR-2569-02`);
  await expect(page.getByRole("heading", { name: "ไม่พบหน้าที่ต้องการ" })).toBeVisible();
});
