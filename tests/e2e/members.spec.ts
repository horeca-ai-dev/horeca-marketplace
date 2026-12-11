/**
 * S7-A1 — the members page (stretch S7, ADR 020): the owner invites a colleague, sees the set-password link once,
 * and cancels the invitation. The test leaves nothing behind: a cancelled invitation deletes its user.
 *
 * Seed data: Hotel Adriatik (buyer-hotel is its owner). The invited address is a fixed one that no seed account
 * has; an invitation a broken earlier run left is cancelled first. The link is read from the screen — it is the
 * same one the e-mail carries. Accepting it (setting a password, signing in) is NOT done here: an active member
 * cannot be removed, so every run would leave one more in the seed company (manual test script instead).
 */
import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, pageAs, toast } from "./helpers";

const INVITED_NAME = "E2E Pozvani Član";
const INVITED_EMAIL = "e2e-pozivnica@demo.local";

/**
 * The buttons at the bottom of the open dialog. Its corner "×" carries the same accessible name as the footer's
 * cancel / close button (`closeLabel`), so a footer button is always looked up here, never in the whole dialog.
 */
const dialogFooter = (page: Page) =>
  page.getByRole("dialog").locator('[data-slot="dialog-footer"]');

const invitedRow = (page: Page) =>
  page.getByRole("row").filter({ hasText: INVITED_EMAIL });

async function cancelInvitation(page: Page) {
  await page
    .getByRole("button", { name: `Otkažite pozivnicu: ${INVITED_NAME}` })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText(`Otkažite pozivnicu za: ${INVITED_NAME}?`),
  ).toBeVisible();
  await dialogFooter(page)
    .getByRole("button", { name: "Otkažite pozivnicu", exact: true })
    .click();
  await expect(
    toast(page, `Pozivnica je otkazana: ${INVITED_NAME}.`),
  ).toBeVisible();
  await expect(invitedRow(page)).toHaveCount(0);
}

test("the owner invites a colleague, sees the link once and cancels the invitation", async ({
  browser,
}) => {
  const page = await pageAs(browser, ACCOUNTS.buyerHotel);

  // The page is reached from the company page (no entry of its own in the navigation).
  await page.goto("/kupac/firma");
  await page.getByRole("link", { name: "Članovi firme" }).click();
  await expect(page).toHaveURL(/\/kupac\/firma\/clanovi$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Članovi firme" }),
  ).toBeVisible();

  // The owner's own row.
  const own = page.getByRole("row").filter({ hasText: ACCOUNTS.buyerHotel });
  await expect(own).toContainText("(Vi)");
  await expect(own).toContainText("Vlasnik");
  await expect(own).toContainText("Aktivan");

  // What an earlier, broken run left.
  if ((await invitedRow(page).count()) > 0) await cancelInvitation(page);

  // Invite.
  await page.getByRole("button", { name: "Pozovite člana" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Ime i prezime").fill(INVITED_NAME);
  await dialog.getByLabel("E-mail adresa").fill(INVITED_EMAIL);
  await dialogFooter(page)
    .getByRole("button", { name: "Pošaljite pozivnicu" })
    .click();

  // The link, once: with the warning, in a read-only field, never in the address bar.
  await expect(
    dialog.getByRole("heading", { name: "Pozivnica je poslata" }),
  ).toBeVisible();
  await expect(dialog.getByText("Ovaj link vidite samo sada.")).toBeVisible();
  const link = dialog.getByLabel("Link za postavljanje lozinke");
  await expect(link).toHaveValue(/\/api\/auth\/reset-password\/[^/?]+\?/);
  await expect(link).toHaveAttribute("readonly", "");
  await expect(
    dialogFooter(page).getByRole("button", { name: "Kopirajte link" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/kupac\/firma\/clanovi$/);

  // Closed: the link is gone, the invitation is a row.
  await dialogFooter(page)
    .getByRole("button", { name: "Zatvorite", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Link za postavljanje lozinke")).toHaveCount(0);
  await expect(invitedRow(page)).toContainText(INVITED_NAME);
  await expect(invitedRow(page)).toContainText("Član");
  await expect(invitedRow(page)).toContainText("Pozvan");

  // The same address again: refused on the e-mail field, no second link.
  await page.getByRole("button", { name: "Pozovite člana" }).click();
  await dialog.getByLabel("Ime i prezime").fill(INVITED_NAME);
  await dialog.getByLabel("E-mail adresa").fill(INVITED_EMAIL);
  await dialogFooter(page)
    .getByRole("button", { name: "Pošaljite pozivnicu" })
    .click();
  await expect(
    dialog
      .getByText(
        "Nalog sa ovom e-mail adresom već postoji. Jedna osoba može biti član samo jedne firme.",
      )
      .first(),
  ).toBeVisible();
  await dialogFooter(page)
    .getByRole("button", { name: "Odustanite", exact: true })
    .click();

  // A reload shows the same row and no link anywhere.
  await page.reload();
  await expect(invitedRow(page)).toContainText("Pozvan");
  await expect(page.getByText("/api/auth/reset-password/")).toHaveCount(0);

  await cancelInvitation(page);
  await page.context().close();
});
