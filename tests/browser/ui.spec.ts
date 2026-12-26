import { expect, test } from "@playwright/test";

test("Persian RTL private dashboard and mobile navigation", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "نمای کلی پنل" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByText("فهرست کانفیگ‌ها خصوصی است")).toBeVisible();
  await page.getByRole("button", { name: "ورود مدیر" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("توکن مدیر")).toHaveAttribute(
    "type",
    "password",
  );
  await page.getByRole("button", { name: "بستن", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "باز کردن منو" }).click();
  await page.getByRole("button", { name: "تست اتصال", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "اعتبارسنجی سرتاسری" }),
  ).toBeVisible();
  await expect(
    page.getByText("سلامت API با سلامت کانفیگ یکسان نیست."),
  ).toBeVisible();
});
