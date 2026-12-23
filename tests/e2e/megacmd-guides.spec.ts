import { expect, test, type Locator, type Page } from '@playwright/test';

type Heading = { level: 'h2' | 'h3'; text: string; id: string };
type Guide = {
  href: string;
  title: string;
  introId: string;
  intro: string;
  headings: Heading[];
};

const guides: Guide[] = [
  {
    href: '/megacmd/backups/',
    title: 'BACKUP',
    introId: 'mega-backups---megacmd-を使ったフォルダのバックアップ',
    intro: 'MEGA-BACKUPS - MEGAcmd を使ったフォルダのバックアップ',
    headings: [
      { level: 'h2', text: '作成', id: '作成' },
      { level: 'h2', text: '一覧表示', id: '一覧表示' },
      { level: 'h3', text: '追加情報', id: '追加情報' },
      { level: 'h3', text: 'バックアップ履歴：', id: 'バックアップ履歴' },
      { level: 'h2', text: '操作：', id: '操作' },
      { level: 'h3', text: '中止', id: '中止' },
      { level: 'h3', text: '削除', id: '削除' },
      { level: 'h3', text: '設定変更', id: '設定変更' },
    ],
  },
  {
    href: '/megacmd/debug/',
    title: 'DEBUG',
    introId: 'megacmd-のデバッグ',
    intro: 'MEGAcmd のデバッグ',
    headings: [
      { level: 'h2', text: 'ログへのアクセス方法', id: 'ログへのアクセス方法' },
      { level: 'h2', text: '起動時の詳細度設定', id: '起動時の詳細度設定' },
      { level: 'h2', text: '単一コマンドの詳細度制御', id: '単一コマンドの詳細度制御' },
      { level: 'h2', text: 'JSON ログ', id: 'json-ログ' },
      { level: 'h2', text: 'ローテーティングロガーの設定', id: 'ローテーティングロガーの設定' },
    ],
  },
  {
    href: '/megacmd/ftp/',
    title: 'FTP',
    introId: 'mega-ftp---megacmd-でファイルを-ftp-サーバーとして公開する',
    intro: 'MEGA-FTP - MEGAcmd でファイルを FTP サーバーとして公開する',
    headings: [
      { level: 'h2', text: 'フォルダを公開する', id: 'フォルダを公開する' },
      { level: 'h2', text: 'ストリーミング', id: 'ストリーミング' },
      { level: 'h2', text: '問題点', id: '問題点' },
      { level: 'h2', text: '公開中の場所の一覧', id: '公開中の場所の一覧' },
      { level: 'h2', text: '追加機能・設定', id: '追加機能設定' },
      { level: 'h3', text: 'ポート番号と公開サーバー', id: 'ポート番号と公開サーバー' },
      { level: 'h3', text: 'FTPS', id: 'ftps' },
      { level: 'h3', text: '公開の停止', id: '公開の停止' },
      { level: 'h2', text: 'プラットフォーム別手順', id: 'プラットフォーム別手順' },
      { level: 'h3', text: 'Windows', id: 'windows' },
      { level: 'h3', text: 'Mac', id: 'mac' },
      { level: 'h3', text: 'Linux', id: 'linux' },
    ],
  },
  {
    href: '/megacmd/fuse/',
    title: 'FUSE',
    introId: 'mega-fuse---megacmd-でfuseとしてファイルを提供する',
    intro: 'MEGA-FUSE - MEGAcmd で「FUSE」としてファイルを提供する',
    headings: [
      { level: 'h2', text: 'ローカルキャッシュ', id: 'ローカルキャッシュ' },
      { level: 'h3', text: '重要な注意点', id: '重要な注意点' },
      { level: 'h2', text: 'ストリーミング', id: 'ストリーミング' },
      { level: 'h2', text: '使い方', id: '使い方' },
      { level: 'h3', text: '新しいマウントの作成', id: '新しいマウントの作成' },
      { level: 'h3', text: 'マウントの表示', id: 'マウントの表示' },
      { level: 'h3', text: 'マウントの有効化・無効化', id: 'マウントの有効化無効化' },
      { level: 'h3', text: '設定の調整', id: '設定の調整' },
      { level: 'h3', text: 'マウントの削除', id: 'マウントの削除' },
      { level: 'h2', text: '問題', id: '問題' },
    ],
  },
  {
    href: '/megacmd/webdav/',
    title: 'WEBDAV',
    introId: 'mega-webdav---megacmd-でファイルを-webdav-サーバーとして提供する',
    intro: 'MEGA-WEBDAV - MEGAcmd でファイルを WEBDAV サーバーとして提供する',
    headings: [
      { level: 'h2', text: 'フォルダを提供する', id: 'フォルダを提供する' },
      { level: 'h2', text: 'ストリーミング', id: 'ストリーミング' },
      { level: 'h2', text: '問題点', id: '問題点' },
      { level: 'h2', text: '一覧表示', id: '一覧表示' },
      { level: 'h2', text: '追加機能/設定', id: '追加機能設定' },
      { level: 'h3', text: 'ポート & 公開サーバー', id: 'ポート--公開サーバー' },
      { level: 'h3', text: 'HTTPS', id: 'https' },
      { level: 'h3', text: '提供停止', id: '提供停止' },
      { level: 'h2', text: 'プラットフォーム', id: 'プラットフォーム' },
      { level: 'h3', text: 'Windows', id: 'windows' },
      { level: 'h3', text: 'Mac', id: 'mac' },
      { level: 'h3', text: 'Linux', id: 'linux' },
    ],
  },
];

const ftp = guides[2];
const webdav = guides[4];

function expectedToc(guide: Guide) {
  return [
    { href: '#_top', text: '概要' },
    ...guide.headings.map((heading) => ({ href: `#${heading.id}`, text: heading.text })),
  ];
}

async function tocLinks(page: Page, root: string) {
  return page.locator(`${root} a`).evaluateAll((links) =>
    links.map((link) => ({
      href: decodeURIComponent(link.getAttribute('href') ?? ''),
      text: (link.textContent ?? '').replace(/\s+/g, ' ').trim(),
    })),
  );
}

async function paragraphLinks(page: Page, fragment: string) {
  const links = page.locator('.sl-markdown-content p a');
  const matched: Locator[] = [];
  const count = await links.count();
  for (let index = 0; index < count; index++) {
    const href = await links.nth(index).getAttribute('href');
    if (href && decodeURIComponent(href) === `#${fragment}`) matched.push(links.nth(index));
  }
  return matched;
}

async function scrollToTop(page: Page) {
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
}

test.describe('MEGAcmd guide heading hierarchy', () => {
  for (const guide of guides) {
    test(`${guide.title} has one title, the old intro anchor, and a matching table of contents`, async ({
      page,
    }) => {
      await page.goto(guide.href);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('h1')).toHaveText(guide.title);
      await expect(page.locator('h1')).toHaveAttribute('id', '_top');
      const intro = page.locator(`.sl-markdown-content [id="${guide.introId}"]`);
      await expect(intro).toHaveCount(1);
      await expect(intro).toHaveText(guide.intro);
      await expect(intro).toHaveJSProperty('tagName', 'P');
      const headings = await page.locator('.sl-markdown-content :is(h1, h2, h3, h4, h5, h6)').evaluateAll(
        (nodes) =>
          nodes.map((node) => ({
            level: node.tagName.toLowerCase(),
            id: node.id,
            text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
          })),
      );
      expect(headings).toEqual(
        guide.headings.map((heading) => ({
          level: heading.level,
          id: heading.id,
          text: heading.text,
        })),
      );
      const toc = expectedToc(guide);
      expect(await tocLinks(page, 'starlight-toc')).toEqual(toc);
      expect(await tocLinks(page, 'mobile-starlight-toc')).toEqual(toc);
    });
  }
});

for (const [guide, fragment, level] of [
  [ftp, 'プラットフォーム別手順', 'h2'],
  [webdav, 'プラットフォーム', 'h2'],
] as const) {
  test(`${guide.title} platform links reach #${fragment}`, async ({ page }) => {
    await page.goto(guide.href);
    const links = await paragraphLinks(page, fragment);
    expect(links).toHaveLength(2);
    const target = page.locator(`${level}[id="${fragment}"]`);
    for (const link of links) {
      await scrollToTop(page);
      await expect(target).not.toBeInViewport();
      await link.click();
      await expect.poll(() => page.evaluate(() => decodeURIComponent(location.hash))).toBe(
        `#${fragment}`,
      );
      await expect(target).toBeInViewport();
    }
  });
}

test('MEGAcmd guides stay within a narrow screen and the mobile contents reach the platform sections', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const guide of guides) {
    await page.goto(guide.href);
    await expect(page.locator('h1')).toHaveText(guide.title);
    await expect(page.locator('mobile-starlight-toc summary')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  for (const [guide, fragment] of [
    [ftp, 'プラットフォーム別手順'],
    [webdav, 'プラットフォーム'],
  ] as const) {
    await page.goto(guide.href);
    await page.locator('mobile-starlight-toc summary').click();
    const tocLink = page.locator('mobile-starlight-toc a').filter({
      hasText: fragment,
    });
    await expect(tocLink).toBeVisible();
    await tocLink.click();
    await expect.poll(() => page.evaluate(() => decodeURIComponent(location.hash))).toBe(
      `#${fragment}`,
    );
    await expect(page.locator(`h2[id="${fragment}"]`)).toBeInViewport();
  }
});

test('MEGAcmd guides keep headings and platform links without JavaScript', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  for (const guide of guides) {
    await page.goto(guide.href);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveText(guide.title);
    await expect(page.locator(`[id="${guide.introId}"]`)).toHaveText(guide.intro);
    await expect(page.locator('.sl-markdown-content h1')).toHaveCount(0);
  }
  for (const [guide, fragment] of [
    [ftp, 'プラットフォーム別手順'],
    [webdav, 'プラットフォーム'],
  ] as const) {
    await page.goto(guide.href);
    const links = await paragraphLinks(page, fragment);
    expect(links).toHaveLength(2);
    await links[0].click();
    await expect(page).toHaveURL((url) => decodeURIComponent(url.hash) === `#${fragment}`);
    await expect(page.locator(`h2[id="${fragment}"]`)).toBeVisible();
    await page.goto(`${guide.href}#${encodeURIComponent(fragment)}`);
    await expect(page.locator(`h2[id="${fragment}"]`)).toBeVisible();
  }
  await context.close();
});
