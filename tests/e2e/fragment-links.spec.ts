import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { parseHTML } from 'linkedom';
import catalog from '../../src/data/manual-catalog.json' with { type: 'json' };
import type { CatalogEntry } from '../../src/lib/catalog';
import { decodeFragment } from '../../tools/manual/fragment-links';

const entries = catalog as CatalogEntry[];
const hrefOf = (suffix: string) => {
  const entry = entries.find((item) => item.id.endsWith(suffix));
  if (!entry) throw new Error(`Missing generated manual ${suffix}`);
  return entry.href;
};

test('versioned manual HTML resolves in-body and TOC fragment links without duplicate ids', async ({
  request,
}) => {
  test.setTimeout(180_000);
  expect(entries.length).toBeGreaterThan(0);
  const external = process.env.MANUAL_TEST_BASE_URL;
  const problems: string[] = [];
  for (const entry of entries) {
    let html = '';
    if (external) {
      const response = await request.get(entry.href);
      html = await response.text();
      if (!response.ok() || !html.trim()) {
        problems.push(`${entry.id} HTTP ${response.status()}`);
        continue;
      }
    } else {
      html = await readFile(join(process.cwd(), 'dist', entry.href.slice(1), 'index.html'), 'utf8');
      if (!html.trim()) {
        problems.push(`${entry.id} empty`);
        continue;
      }
    }
    const { document } = parseHTML(html);
    const content = document.querySelector('.sl-markdown-content');
    if (!content) {
      problems.push(`${entry.id} missing content`);
      continue;
    }
    const ids = new Set<string>();
    for (const node of Array.from(document.querySelectorAll('[id]'))) {
      const id = node.getAttribute('id');
      if (!id) continue;
      if (ids.has(id)) problems.push(`${entry.id} duplicate ${id}`);
      ids.add(id);
    }
    const names = new Set(
      Array.from(document.querySelectorAll('a[name]'))
        .map((node) => node.getAttribute('name'))
        .filter((name): name is string => Boolean(name)),
    );
    const links = [
      ...Array.from(content.querySelectorAll('a[href^="#"]')),
      ...Array.from(document.querySelectorAll('starlight-toc a[href^="#"]')),
    ];
    for (const link of links) {
      const fragment = decodeFragment(link.getAttribute('href') ?? '');
      if (!fragment) continue;
      if (!ids.has(fragment) && !names.has(fragment))
        problems.push(`${entry.id} unresolved ${link.getAttribute('href')}`);
    }
  }
  expect(problems.length, problems.slice(0, 12).join('\n')).toBe(0);
});

test('representative fragment targets land on their content without JavaScript', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
    baseURL,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const cases = [
    ['openpgp/28315eaa57c3', '#AES', /AES/],
    ['fhs/05268acaf6ff', '#7-5--Acknowledgments', /謝辞/],
    ['openssl/4f5b53ec39d2', '#pkcs12', /PKCS12/],
    ['openssl/4f5b53ec39d2', '#x509', /X509/],
    ['swaks/806746c4abf3', '#user-content-deprecations', /非推奨/],
    ['swaks/806746c4abf3', '#CONFIGURATION-FILES', /設定ファイル/],
    ['cut/4a0ccc004a73', '#index-_002d_002dbytes-5', /-b byte-list/],
    ['smb.conf/04dcc678b4e4', '#BROWSEABLE', /net view/],
    ['mount.cifs/c03946ba5da2', '#CACHE-COHERENCY', /キャッシュの一貫性/],
    ['cifscreds/c9d5839c9624', '#COMMANDS', /コマンド/],
  ] as const;
  for (const [suffix, hash, text] of cases) {
    const targetUrl = new URL(hash, new URL(hrefOf(suffix), baseURL).href);
    await page.goto(targetUrl.href);
    const target = page.locator(`[id="${hash.slice(1)}"]`);
    await expect(target, suffix).toBeVisible();
    await expect(target, suffix).toBeInViewport();
    await expect(target, suffix).toContainText(text);
    const link = page.locator(`.sl-markdown-content a:not(.sl-anchor-link)[href="${hash}"]`);
    await expect(link.first(), suffix).toBeVisible();
  }
  const aws = new URL(hrefOf('aws-ssm-describe-available-patches/df8e1bff7a9e'), baseURL);
  await page.goto(aws.href);
  await expect(page.locator('.sl-markdown-content a[href="#id1"]')).toHaveCount(0);
  await expect(page.locator('.sl-markdown-content')).toContainText('PATCH_SET');
  await expect(page.locator('.sl-markdown-content')).toContainText('**');
  await context.close();
});
