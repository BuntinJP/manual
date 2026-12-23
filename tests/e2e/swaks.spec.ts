import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { parseHTML } from 'linkedom';

test('Swaks Quick Start shows each example verbatim after its Japanese description', async ({
  page,
}) => {
  const manual = 'manuals/swaks/swaks/20240103.0/upstream/1/swaks/806746c4abf3';
  const { document } = parseHTML(await readFile(`${manual}/source.html`, 'utf8'));
  const expected = Array.from(
    document.querySelectorAll('article.markdown-body > p + ul pre code'),
    (code) => code.textContent,
  );
  expect(expected).toHaveLength(6);

  await page.goto(`/${manual}/`);
  const examples = page.locator('.sl-markdown-content > p + ul > li > pre > code');
  expect(await examples.allTextContents()).toEqual(expected);
  const descriptions = ['ポート25', 'CRAM-MD5', 'EICAR', 'GTUBE', 'LMTP', '検証できない'];
  for (const [index, description] of descriptions.entries()) {
    const code = examples.nth(index);
    await expect(code).toBeVisible();
    expect(
      await code.evaluate((el) => el.closest('ul')?.previousElementSibling?.textContent),
    ).toContain(description);
  }
});
