import type { Page } from "@playwright/test";

/** The desktop breadcrumbs' last link: the page this one was reached from (what the in-page "← Back" link used to be). */
export const backCrumb = (page: Page) => page.getByTestId("breadcrumbs").getByRole("link").last();
