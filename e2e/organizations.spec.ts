import { expect, test, type Page } from "@playwright/test";
import { E2E_ADMIN_PASSWORD, E2E_ADMIN_USERNAME } from "./config";

const ORG_USERNAME = "orguser1";
const ORG_PASSWORD = "orguser1-Password-1";
const ORG_USER_NAME = "วิไล หน่วยงาน";
const CUSTOMER = "กรมทดสอบระบบ";

async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("ชื่อผู้ใช้").fill(username);
  await page.getByLabel("รหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function logout(page: Page, fullName: string) {
  await page.getByRole("button", { name: fullName }).click();
  await page.getByRole("menuitem", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test("organizations: admin creates one, a user picks it, the users list shows it", async ({ page }) => {
  await login(page, E2E_ADMIN_USERNAME, E2E_ADMIN_PASSWORD);

  // admin creates a customer organization
  await page.getByRole("link", { name: "หน่วยงาน", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/organizations$/);
  await page.getByRole("button", { name: "เพิ่มหน่วยงาน" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่อหน่วยงาน").fill(CUSTOMER);
  await dialog.getByLabel("ประเภท").selectOption("CUSTOMER");
  await dialog.getByRole("button", { name: "บันทึก" }).click();
  await expect(dialog).toBeHidden();
  const orgRow = page.getByRole("row", { name: new RegExp(CUSTOMER) });
  await expect(orgRow).toContainText("ลูกค้า");
  await expect(orgRow).toContainText("ใช้งาน");

  // a duplicate name in another case is refused in the dialog
  await page.getByRole("button", { name: "เพิ่มหน่วยงาน" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่อหน่วยงาน").fill(` ${CUSTOMER} `);
  await dialog.getByRole("button", { name: "บันทึก" }).click();
  await expect(dialog.getByRole("alert")).toContainText("ชื่อหน่วยงานนี้มีอยู่แล้ว");
  await dialog.getByRole("button", { name: "ยกเลิก" }).click();

  // admin creates a plain user without an organization
  await page.getByRole("link", { name: "ผู้ใช้งาน", exact: true }).click();
  await page.getByRole("button", { name: "เพิ่มผู้ใช้งาน" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่อผู้ใช้", { exact: true }).fill(ORG_USERNAME);
  await dialog.getByLabel("ชื่อ-นามสกุล").fill(ORG_USER_NAME);
  await dialog.getByLabel("รหัสผ่าน", { exact: false }).fill(ORG_PASSWORD);
  await dialog.getByRole("button", { name: "บันทึก" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row", { name: new RegExp(ORG_USERNAME) })).toContainText("-");
  await logout(page, "ผู้ดูแลระบบ");

  // the user picks the organization on their account page, reached from the user menu
  await login(page, ORG_USERNAME, ORG_PASSWORD);
  await page.getByRole("button", { name: ORG_USER_NAME }).click();
  await page.getByRole("menuitem", { name: "หน่วยงานของฉัน" }).click();
  await expect(page).toHaveURL(/\/account\/organization$/);
  await expect(page.getByTestId("current-organization")).toHaveText("ไม่ระบุ");
  await page.getByLabel("หน่วยงาน", { exact: true }).selectOption({ label: CUSTOMER });
  await page.getByRole("button", { name: "บันทึก" }).click();
  await expect(page.getByRole("status")).toHaveText("บันทึกหน่วยงานแล้ว");
  await expect(page.getByTestId("current-organization")).toHaveText(CUSTOMER);
  // the user menu shows the organization under the name
  await expect(page.locator(".user-menu-org")).toHaveText(CUSTOMER);
  await logout(page, ORG_USER_NAME);

  // admin sees it on the users list, and the user count on the organizations page
  await login(page, E2E_ADMIN_USERNAME, E2E_ADMIN_PASSWORD);
  await page.goto("/admin/users");
  await expect(page.getByRole("row", { name: new RegExp(ORG_USERNAME) })).toContainText(CUSTOMER);
  await page.goto("/admin/organizations");
  await expect(page.getByRole("row", { name: new RegExp(CUSTOMER) }).getByRole("cell").nth(2)).toHaveText("1");

  // deleting it while a user is in it is refused with the count
  page.once("dialog", (d) => d.accept());
  await page.getByRole("row", { name: new RegExp(CUSTOMER) }).getByRole("button", { name: "ลบ" }).click();
  await expect(page.getByRole("row", { name: new RegExp(CUSTOMER) }).getByRole("alert")).toHaveText(
    "ลบไม่ได้ มีผู้ใช้ 1 คนอยู่ในหน่วยงานนี้",
  );
});
