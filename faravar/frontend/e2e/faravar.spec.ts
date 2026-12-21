import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";

const PASSWORD = "sample-password-1";
const COMPANY = "شرکت نمونه";

async function send(api: APIRequestContext, path: string, data: object) {
  const r = await api.post(`/api/v1${path}`, { data });
  expect(r.ok(), `${path}: ${await r.text()}`).toBeTruthy();
  return r.json();
}
async function signIn(page: Page, username: string, password = PASSWORD) {
  await page.goto("/");
  await page.getByLabel("نام کاربری").fill(username);
  await page.getByLabel("رمز عبور").fill(password);
  await page.getByRole("button", { name: "ورود", exact: true }).click();
  await expect(page.getByRole("heading", { name: "میز کار" })).toBeVisible();
}
async function as(browser: Browser, username: string) {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, username);
  return page;
}
async function register(page: Page, name: string) {
  await page.goto("/entities");
  await page.getByRole("button", { name: "ثبت موجودیت" }).click();
  await page.getByRole("dialog").getByLabel("نام", { exact: false }).first().fill(name);
  await page.getByRole("dialog").getByRole("button", { name: "ثبت موجودیت" }).click();
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL });
  await send(api, "/auth/login", { username: "admin", password: "faravar-local-only" });
  const company = (await send(api, "/admin/companies", { name: COMPANY })).id;
  for (const [username, name, role] of [["registrar", "ثبت‌کنندهٔ نمونه", "registrar"], ["manager", "مدیر نمونه", "company_admin"]]) {
    const person = await send(api, "/entities", { display_name: name, ontological_kind: "capital", company_id: company });
    const user = await send(api, "/admin/users", { username, full_name: name, password: PASSWORD, entity_id: person.id });
    await send(api, `/admin/users/${user.id}/roles`, { role, company_id: company });
    if (role === "company_admin") await send(api, "/relations", { relation_type: "authority_grant", subject_entity_id: person.id, rights: { actions: ["*"] }, company_id: company });
  }
  await api.dispose();
});

test("a wrong password is refused with a reason", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("نام کاربری").fill("registrar");
  await page.getByLabel("رمز عبور").fill("not-the-password");
  await page.getByRole("button", { name: "ورود", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
});

test("registering the same thing twice asks why it is not the same", async ({ page }) => {
  await signIn(page, "registrar");
  await register(page, "دستگاه تزریق آزمون");
  await expect(page.getByRole("heading", { name: "دستگاه تزریق آزمون" })).toBeVisible();
  await register(page, "دستگاه تزريق آزمون"); // Arabic yeh: the same name typed on another keyboard
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("موارد مشابه")).toBeVisible();
  await dialog.getByLabel(/چرا این موجودیت/).fill("دستگاه دوم همان مدل");
  await dialog.getByRole("button", { name: "ثبت با وجود مشابه" }).click();
  await expect(dialog).toBeHidden();
  await page.goto("/entities");
  await page.getByLabel("جست‌وجو").fill("تزریق آزمون");
  await expect(page.getByRole("row")).toHaveCount(3);
});

test("a void needs a second person, and the record stays in history", async ({ page, browser }) => {
  await signIn(page, "registrar");
  await register(page, "ثبت اشتباه");
  await expect(page.getByRole("heading", { name: "ثبت اشتباه" })).toBeVisible();
  const address = page.url();
  await page.getByRole("button", { name: "درخواست ابطال" }).first().click();
  await page.getByLabel(/دلیل ابطال/).fill("دو بار ثبت شد");
  await page.getByRole("button", { name: "ثبت درخواست ابطال" }).click();
  await expect(page.getByRole("status").filter({ hasText: "در انتظار تأیید" })).toBeVisible();
  await page.goto("/changes");
  await expect(page.getByText("درخواست خودتان")).toBeVisible();
  await expect(page.getByRole("button", { name: "بررسی", exact: true })).toHaveCount(0);

  const manager = await as(browser, "manager");
  await manager.goto("/changes");
  await manager.getByRole("button", { name: "بررسی", exact: true }).click();
  await manager.getByLabel(/^تصمیم/).selectOption("yes");
  await manager.getByLabel(/دلیل تصمیم/).fill("تأیید شد");
  await manager.getByRole("button", { name: "ثبت تصمیم" }).click();
  await expect(manager.getByText("درخواستی با این شرط‌ها نیست")).toBeVisible();

  await page.goto("/entities");
  await page.getByLabel("جست‌وجو").fill("ثبت اشتباه");
  await expect(page.getByText("موجودیتی با این شرط‌ها نیست")).toBeVisible();
  const history = await page.request.get(`/api/v1/entities/${address.split("/").pop()}/history`);
  expect(JSON.stringify(await history.json())).toContain("voided");
});

test("looking at the past shows the past and allows no writing", async ({ page }) => {
  await signIn(page, "registrar");
  await page.getByRole("link", { name: "موجودیت‌ها" }).click();
  await expect(page.getByRole("link", { name: "دستگاه تزریق آزمون" }).first()).toBeVisible();
  await page.getByLabel("وضعیت در تاریخ").fill("1400/13/01");
  await page.getByRole("button", { name: "نمایش", exact: true }).click();
  await expect(page.getByText("تاریخ شمسی بنویسید")).toBeVisible();
  await page.getByLabel("وضعیت در تاریخ").fill("۱۴۰۰/۰۱/۰۱");
  await page.getByRole("button", { name: "نمایش", exact: true }).click();
  await expect(page.getByText("موجودیتی با این شرط‌ها نیست")).toBeVisible();
  await expect(page.getByText("نمای گذشته، فقط خواندنی")).toBeVisible();
  await expect(page.getByRole("button", { name: "ثبت موجودیت" })).toHaveCount(0);
  await page.getByRole("button", { name: "بازگشت به اکنون" }).click();
  await expect(page.getByRole("button", { name: "ثبت موجودیت" })).toBeVisible();
});

test("an intake is triaged by a manager and becomes a case", async ({ page, browser }) => {
  await signIn(page, "registrar");
  await page.goto("/workflow");
  await page.getByRole("button", { name: "ثبت آورده" }).click();
  await page.getByRole("dialog").getByLabel(/عنوان/).fill("کاهش ضایعات");
  await page.getByRole("dialog").getByLabel(/نوع/).selectOption("idea");
  await page.getByRole("dialog").getByRole("button", { name: "ثبت آورده" }).click();
  await expect(page.getByText("کاهش ضایعات")).toBeVisible();
  await expect(page.getByRole("button", { name: "گزینش", exact: true })).toHaveCount(0);

  const manager = await as(browser, "manager");
  await manager.goto("/workflow");
  await manager.getByRole("button", { name: "گزینش", exact: true }).click();
  await manager.getByLabel(/^تصمیم/).selectOption("accept");
  await manager.getByLabel(/^دلیل/).fill("هم‌راستا با هدف");
  await manager.getByRole("button", { name: "ثبت تصمیم" }).click();
  await expect(manager.getByRole("dialog")).toBeHidden();

  await page.reload();
  await page.getByRole("button", { name: "گشودن پرونده" }).click();
  await page.getByRole("dialog").getByLabel(/ارزش خالص مورد انتظار/).fill("۵۰۰٬۰۰۰٬۰۰۰");
  await page.getByRole("dialog").getByRole("button", { name: "گشودن پرونده" }).click();
  await expect(page).toHaveURL(/\/cases\//);
  await expect(page.getByRole("heading", { name: "کاهش ضایعات" })).toBeVisible();
});

test("a faulty file writes nothing", async ({ page }) => {
  await signIn(page, "registrar");
  await page.goto("/import");
  const file = (body: string) => page.getByLabel("فایل", { exact: true }).setInputFiles({ name: "items.csv", mimeType: "text/csv", buffer: Buffer.from(body) });
  await file("item_code,name\nA-1,قطعهٔ یک\nA-2,\n");
  await page.getByRole("button", { name: "بررسی فایل" }).click();
  await expect(page.getByRole("alert")).toContainText("۳");
  await file("item_code,name\nA-1,قطعهٔ یک\nA-2,قطعهٔ دو\n");
  await page.getByRole("button", { name: "بررسی فایل" }).click();
  await page.getByRole("button", { name: "ثبت ۲ ردیف" }).click();
  await expect(page.getByRole("status").filter({ hasText: "۲ ردیف ثبت شد" })).toBeVisible();
});
