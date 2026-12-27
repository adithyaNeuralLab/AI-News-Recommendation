import { test, expect } from "@playwright/test";

test.describe("AI NewsHub Core End-to-End Flows", () => {
  test("login / register modal, semantic search, summary levels, offline bookmark sync, comment & admin moderation", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".brand-title")).toContainText("AI NewsHub");

    // 1. Account registration & login flow
    await page.click("#authAccountBtn");
    await expect(page.locator("#authModal")).toBeVisible();
    const uniqueEmail = `e2e_${Date.now()}@ainewshub.test`;
    await page.fill("#regName", "Playwright Reader");
    await page.fill("#regEmail", uniqueEmail);
    await page.fill("#regPassword", "StrongE2ePass!99");
    await page.click('#registerForm button[type="submit"]');
    await expect(page.locator("#authModalBody")).toContainText("Playwright Reader");
    await page.click('#authModal [data-close-modal="authModal"]');

    // 2. Semantic Search flow
    await page.click("#tab-explore");
    await page.fill("#searchInput", "artificial intelligence");
    await page.check("#semanticSearchToggle");
    await page.click('#exploreSearchForm button[type="submit"]');
    await expect(page.locator("#exploreGrid .news-card").first()).toBeVisible();

    // 3. Article Summary Levels & Comment posting
    await page.locator('#exploreGrid .news-card [data-action="preview"]').first().click();
    await expect(page.locator("#articleModal")).toBeVisible();
    await page.click('[data-summary-level="eli12"]');
    await expect(page.locator("#articleModalBody")).not.toBeEmpty();

    const commentText = `Playwright E2E discussion comment ${Date.now()}`;
    await page.fill("#commentInput", commentText);
    await page.click('#commentForm button[type="submit"]');
    await expect(page.locator("#commentsList")).toContainText(commentText);
    await page.click('#articleModal [data-close-modal="articleModal"]');

    // 4. Bookmark & Offline Vault Sync
    await page.locator('#exploreGrid .news-card [data-action="offline-toggle"]').first().click();
    await page.click("#tab-bookmarks");
    await expect(page.locator("#bookmarksGrid .news-card").first()).toBeVisible();
    await page.click("#syncNowBtn");

    // 5. Admin & Moderation Console (switch to Admin U101)
    await page.selectOption("#userSelect", "U101");
    await page.click("#tab-admin");
    await expect(page.locator("#adminContainer")).toContainText("Executive Analytics Suite");
    await expect(page.locator("#adminContainer")).toContainText("Security Audit Log");
  });
});
