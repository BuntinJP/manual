import { expect, test } from '@playwright/test';

const guides = [
  ['/megacmd/backups/', 'BACKUP', 'mega-backups---megacmd-を使ったフォルダのバックアップ', 'h2#操作', 'h3#中止'],
  ['/megacmd/debug/', 'DEBUG', 'megacmd-のデバッグ', 'h2#ログへのアクセス方法'],
  ['/megacmd/ftp/', 'FTP', 'mega-ftp---megacmd-でファイルを-ftp-サーバーとして公開する', 'h2#追加機能設定', 'h3#ftps', 'h2#プラットフォーム別手順', 'h3#windows'],
  ['/megacmd/fuse/', 'FUSE', 'mega-fuse---megacmd-でfuseとしてファイルを提供する', 'h2#使い方', 'h3#重要な注意点'],
  ['/megacmd/webdav/', 'WEBDAV', 'mega-webdav---megacmd-でファイルを-webdav-サーバーとして提供する', 'h2#追加機能設定', 'h3#https', 'h2#プラットフォーム', 'h3#linux'],
] as const;

const jumps = [
  ['/megacmd/ftp/', 'プラットフォーム', 'プラットフォーム別手順'],
  ['/megacmd/ftp/', 'ご利用の OS に応じて', 'プラットフォーム別手順'],
  ['/megacmd/webdav/', 'Platform', 'プラットフォーム'],
  ['/megacmd/webdav/', 'お使いの OS に応じた設定', 'プラットフォーム'],
] as const;

test('five guides keep one title, old anchors, and the revised outline', async ({ page }) => {
  for (const [href, title, introId, ...levels] of guides) {
    await page.goto(href);
    await expect(page.locator('h1')).toHaveText([title]);
    await expect(page.locator('.sl-markdown-content :is(h1, h4)')).toHaveCount(0);
    await expect(page.locator(`[id="${introId}"]`)).toHaveJSProperty('tagName', 'P');
    for (const level of levels) {
      await expect(page.locator(`.sl-markdown-content ${level}`)).toHaveCount(1);
      await expect(page.locator(`starlight-toc a[href="#${level.slice(3)}"]`)).toHaveCount(1);
    }
    const tocResolves = await page.locator('starlight-toc a').evaluateAll(
      (links) =>
        links.length > 1 &&
        links.every((item) => {
          const hash = item.getAttribute('href') ?? '';
          return hash.startsWith('#') && document.getElementById(decodeURIComponent(hash.slice(1)));
        }),
    );
    expect(tocResolves).toBe(true);
  }
});

test('four platform links and the mobile contents reach their headings', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const [href] of guides) {
    await page.goto(href);
    await expect(page.locator('mobile-starlight-toc summary')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  for (const [href, name, id] of jumps) {
    await page.goto(href);
    const target = page.locator(`h2[id="${id}"]`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(target).not.toBeInViewport();
    await page.locator('.sl-markdown-content').getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL((url) => decodeURIComponent(url.hash) === `#${id}`);
    await expect(target).toBeInViewport();
  }
  for (const [href, id] of [['/megacmd/ftp/', 'プラットフォーム別手順'], ['/megacmd/webdav/', 'プラットフォーム']] as const) {
    await page.goto(href);
    await page.locator('mobile-starlight-toc summary').click();
    await page.locator('mobile-starlight-toc').getByRole('link', { name: id, exact: true }).click();
    await expect(page.locator(`h2[id="${id}"]`)).toBeInViewport();
  }
});

test('titles and platform links still move without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  for (const [href, title, introId] of guides) {
    await page.goto(href);
    await expect(page.locator('h1')).toHaveText([title]);
    await expect(page.locator(`[id="${introId}"]`)).toBeVisible();
  }
  for (const [href, name, id] of jumps) {
    await page.goto(href);
    await page.locator('.sl-markdown-content').getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL((url) => decodeURIComponent(url.hash) === `#${id}`);
    await expect(page.locator(`h2[id="${id}"]`)).toBeVisible();
  }
  await context.close();
});
