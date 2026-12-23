import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  discoverManuals,
  loadIR,
  renderMarkdown,
  validateTranslation,
} from '../../tools/manual/core';
import {
  decodeFragment,
  resolveFragmentLinks,
  type FragmentReason,
} from '../../tools/manual/fragment-links';
import { parseManualHtml } from '../../tools/manual/parse';
import type { Block, Manifest, ManualIR, Translation } from '../../tools/manual/schema';

const root = join(import.meta.dir, '../..');
const manifest: Manifest = {
  schemaVersion: 1,
  identity: {
    provider: 'test',
    product: 'base',
    version: '1.0',
    variant: 'default',
    section: '1',
    name: 'demo',
  },
  source: {
    sha256: 'a'.repeat(64),
    format: 'html',
    origin: 'https://example.org/man/demo.html',
    retrievedAt: '2026-09-06T00:00:00Z',
  },
  extraction: {},
};
const translate = (ir: ManualIR): Translation => ({
  schemaVersion: 1,
  sourceSha256: ir.sourceSha256,
  irSha256: 'b'.repeat(64),
  locale: 'ja',
  segments: Object.fromEntries(ir.segments.map((segment) => [segment.id, segment.text])),
});
const render = (html: string, sourceHtml?: string | false) => {
  const ir = parseManualHtml(html, manifest.source.sha256, manifest.source.origin);
  return renderMarkdown(
    manifest,
    ir,
    translate(ir),
    sourceHtml === false ? undefined : (sourceHtml ?? html),
  );
};
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(
      Object.keys(item)
        .sort()
        .map((key) => [key, item[key]]),
    );
  });
const neutralize = (value: string) =>
  value.replace(/ id="[^"]*"/g, '').replace(/<a href="#[^"]*">([^<]*)<\/a>/g, '$1');
const firstDifference = (left: string, right: string) => {
  let index = 0;
  const end = Math.min(left.length, right.length);
  while (index < end && left[index] === right[index]) index++;
  const slice = (value: string) => JSON.stringify(value.slice(Math.max(0, index - 40), index + 40));
  return `${index} ${slice(left)} vs ${slice(right)}`;
};

describe('fragment link rendering', () => {
  test('binds source ids to the corresponding paragraph, list item, term, and table', () => {
    const output = render(
      '<main><p id="p1">Paragraph one.</p><ul><li id="item">Item</li></ul><dl><dt id="term">Flag</dt><dd>Quiet.</dd></dl><table id="codes"><tr><td>0</td></tr></table><p><a href="#p1">p</a> <a href="#item">item</a> <a href="#term">term</a> <a href="#codes">codes</a></p></main>',
    );
    expect(output).toContain('<p id="p1">Paragraph one.</p>');
    expect(output).toContain('<li id="item">');
    expect(output).toContain('<dt id="term">Flag</dt>');
    expect(output).toContain('<table id="codes">');
    expect(output).toContain('href="#p1"');
    expect(output).toContain('href="#item"');
    expect(output).toContain('href="#term"');
    expect(output).toContain('href="#codes"');
  });

  test('aliases wrapper and empty anchors onto the same table without copying their ids', () => {
    const output = render(
      '<main><span id="alias"></span><div id="s2k"><table id="table-1"><tr><td>Registry</td></tr></table></div><p><a href="#alias">alias</a> <a href="#s2k">s2k</a> <a href="#table-1">table</a></p></main>',
    );
    expect(output).toContain('<table id="table-1">');
    expect(output).not.toContain('id="alias"');
    expect(output).not.toContain('id="s2k"');
    expect(output.match(/href="#table-1"/g)).toHaveLength(3);
  });

  test('puts an empty named anchor on the following definition list', () => {
    const output = render(
      '<main><a name="BROWSEABLE"></a><dl><dt>browseable</dt><dd>Shown in the list.</dd></dl><p><a href="#BROWSEABLE">browseable</a></p></main>',
    );
    expect(output).toContain(
      '<dl id="BROWSEABLE"><dt>browseable</dt><dd><p>Shown in the list.</p>',
    );
    expect(output).toContain('href="#BROWSEABLE"');
    expect(output).not.toContain('<a name=');
  });

  test('rewrites a heading name to the existing heading anchor', () => {
    const output = render(
      '<main><h2>7.5. Acknowledgments<a name="acknowledgments"></a></h2><p><a href="#acknowledgments">7.5. Acknowledgments</a></p></main>',
    );
    expect(output).toContain('{#7-5--Acknowledgments}');
    expect(output).toContain('href="#7-5--Acknowledgments"');
    expect(output).not.toContain('href="#acknowledgments"');
    expect(output).not.toContain('id="acknowledgments"');
  });

  test('puts an id inside a definition term on that term', () => {
    const output = render(
      '<main><dl><dt><a id="index-_002d_002dbytes-5"></a><span>-b byte-list</span></dt><dd>Bytes.</dd></dl><p><a href="#index-_002d_002dbytes-5">-b</a></p></main>',
    );
    expect(output).toContain('<dt id="index-_002d_002dbytes-5">');
    expect(output).toContain('<code>-b</code> byte-list');
    expect(output).toContain('href="#index-_002d_002dbytes-5"');
  });

  test('aliases a section id to its heading when the heading id differs by case and hyphens', () => {
    const output = render(
      '<main><section id="cache-coherency"><h3 id="CACHE--COHERENCY">Cache</h3><p>Body text</p></section><p><a href="#cache-coherency">cache</a></p></main>',
    );
    expect(output).toContain('{#CACHE--COHERENCY}');
    expect(output).toContain('href="#CACHE--COHERENCY"');
    expect(output).toContain('Body text');
    expect(output).not.toContain('href="#cache-coherency"');
    expect(output).not.toContain('id="cache-coherency"');
  });

  test('folds only a unique heading or term, including case and user-content differences', () => {
    const heading = render(
      '<main><h2 id="pkcs12">PKCS12</h2><h2 id="user-content-deprecations">Deprecations</h2><dl><dt>Deprecated</dt><dd>Old.</dd></dl><p><a href="#PKCS12">PKCS12</a> <a href="#DEPRECATIONS">go</a></p></main>',
    );
    expect(heading).toContain('href="#pkcs12"');
    expect(heading).toContain('href="#user-content-deprecations"');
    expect(heading).toContain('{#pkcs12}');
    expect(heading).toContain('{#user-content-deprecations}');
    expect(heading).not.toContain('id="PKCS12"');
    expect(heading).not.toContain('id="DEPRECATIONS"');
    const term = render(
      '<main><dl><dt>CONFIGURATION FILES</dt><dd>Paths.</dd></dl><p><a href="#CONFIGURATION-FILES">files</a></p></main>',
    );
    expect(term).toContain('<dt id="CONFIGURATION-FILES">CONFIGURATION FILES</dt>');
    expect(term).toContain('href="#CONFIGURATION-FILES"');
  });

  test('does not choose between several folded terms or a heading and a term', () => {
    const terms = render(
      '<main><dl><dt>Foo Bar</dt><dd>One.</dd><dt>Foo_Bar</dt><dd>Two.</dd></dl><p><a href="#foo-bar">x</a></p></main>',
    );
    expect(terms).toContain('href="#foo-bar"');
    expect(terms).not.toContain('id="foo-bar"');
    const both = render(
      '<main><h2 id="files">Files</h2><dl><dt>files</dt><dd>Body.</dd></dl><p><a href="#FILES">files</a></p></main>',
    );
    expect(both).toContain('href="#FILES"');
    expect(both).toContain('{#files}');
    expect(both).not.toContain('id="FILES"');
  });

  test('keeps text and removes a link whose target is absent from the matching source', () => {
    const output = render(
      '<main><p><a href="#id1"><span class="problematic" id="id2">**</span></a><code>PATCH_SET</code></p></main>',
    );
    expect(output).toContain('<p>**<code>PATCH_SET</code></p>');
    expect(output).not.toContain('href="#id1"');
    expect(output).not.toContain('problematic');
    expect(output).not.toContain('id2');
    expect(output).not.toContain('<a ');
  });

  test('keeps an already valid heading link and does not unlink when the source was not consulted', () => {
    const html = '<main><h2 id="NAME">NAME</h2><p><a href="#NAME">name</a></p></main>';
    const withSource = render(html);
    expect(withSource).toBe(render(html, false));
    expect(withSource).toContain('{#NAME}');
    expect(withSource).toContain('href="#NAME"');
    const missing = '<main><p><a href="#missing">missing</a></p><p id="missing">Target</p></main>';
    expect(render(missing, false)).toContain('href="#missing"');
    expect(render(missing, '<main><h1>Different</h1><p>No</p></main>')).toContain(
      'href="#missing"',
    );
    expect(render(missing)).toContain('<p id="missing">Target</p>');
  });

  test('does not copy source attributes and avoids reserved or colliding ids', () => {
    const copied = render(
      '<main><p id="target" class="note" onclick="alert(1)" data-x="1">See <a href="#target" onclick="alert(2)">here</a>.</p></main>',
    );
    expect(copied).toContain('<p id="target">See <a href="#target">here</a>.</p>');
    expect(copied).not.toContain('onclick');
    expect(copied).not.toContain('class=');
    expect(copied).not.toContain('data-x');
    const collision = render(
      '<main><h2>Notes</h2><p id="Notes">Paragraph</p><p><a href="#Notes">jump</a></p></main>',
    );
    expect(collision).toContain('{#Notes}');
    expect(collision).toContain('<p id="Notes-2">Paragraph</p>');
    expect(collision).toContain('href="#Notes-2"');
    expect(collision).not.toContain('href="#Notes"');
    const reserved = render('<main><p id="_top">Start</p><p><a href="#_top">top</a></p></main>');
    expect(reserved).toContain('Start');
    expect(reserved).not.toContain('id="_top"');
    expect(reserved).not.toContain('href="#_top"');
    expect(reserved).toContain('<p id="ref">Start</p>');
    expect(reserved).toContain('href="#ref"');
    const unsafe = render('<main><p id="bad=id">Unsafe</p><p><a href="#bad=id">go</a></p></main>');
    expect(unsafe).toContain('Unsafe');
    expect(unsafe).not.toContain('bad=id');
    expect(unsafe).toContain('href="#ref"');
  });

  test('leaves a duplicated source id unresolved instead of choosing one copy', () => {
    const html =
      '<main><p id="dup">One</p><p id="dup">Two</p><p><a href="#dup">jump</a></p></main>';
    const ir = parseManualHtml(html, manifest.source.sha256, manifest.source.origin);
    const plan = resolveFragmentLinks(ir, manifest.source.origin, html);
    expect(plan.unmapped).toEqual(['dup']);
    expect(plan.href.size).toBe(0);
    const output = render(html);
    expect(output).toContain('href="#dup"');
    expect(output).toContain('One');
    expect(output).toContain('Two');
    expect(output).not.toContain('id="dup"');
  });

  test('observer bookkeeping does not change the parsed manual', () => {
    const html =
      '<main><div id="outer"><h2 id="H">Title</h2><p id="p">Text <a href="#p">p</a></p><ul><li id="i">Item</li></ul><dl><dt id="t">Term</dt><dd id="d">Body</dd></dl><table id="tb"><caption>Cap</caption><tr><th>A</th></tr><tr><td>B</td></tr></table><blockquote id="q"><p>Quoted</p></blockquote></div></main>';
    const plain = parseManualHtml(html, manifest.source.sha256, manifest.source.origin);
    const observed = parseManualHtml(
      html,
      manifest.source.sha256,
      manifest.source.origin,
      undefined,
      {
        direct() {},
        range() {},
        root() {},
      },
    );
    expect(stable(observed)).toBe(stable(plain));
  });

  test(
    'restores the saved manuals fragment links at their source targets',
    async () => {
      const expected: Record<string, [number, number, number]> = {
        rfc: [1975, 0, 0],
        fhs: [254, 0, 0],
        cut: [11, 0, 0],
        samba: [34, 0, 0],
        'mount.cifs': [5, 0, 0],
        cifscreds: [1, 0, 0],
        libressl: [0, 2, 0],
        swaks: [0, 3, 0],
        aws: [0, 0, 86],
        tmux: [0, 0, 0],
        find: [0, 0, 0],
        openssl: [0, 0, 0],
      };
      const totals: Record<FragmentReason, number> = { positional: 0, fold: 0, unlink: 0 };
      const instances: Record<FragmentReason | 'kept', number> = {
        positional: 0,
        fold: 0,
        unlink: 0,
        kept: 0,
      };
      const families: Record<string, [number, number, number]> = {};
      let fragmentPages = 0;
      let changedPages = 0;
      let plainLeaf = '';
      const familyOf = (leaf: string) => {
        if (leaf.includes('/ietf/openpgp/')) return 'rfc';
        if (leaf.includes('/linuxfoundation/fhs/')) return 'fhs';
        if (leaf.includes('/gnu/coreutils/') && leaf.includes('/cut/')) return 'cut';
        if (leaf.includes('/smb.conf/')) return 'samba';
        if (leaf.includes('/mount.cifs/')) return 'mount.cifs';
        if (leaf.includes('/cifscreds/')) return 'cifscreds';
        if (leaf.includes('/libressl/')) return 'libressl';
        if (leaf.includes('/swaks/swaks/')) return 'swaks';
        if (leaf.includes('/aws/cli/')) return 'aws';
        if (leaf.endsWith('/tmux/258757e0d0dc')) return 'tmux';
        if (leaf.endsWith('/find/72de98371bba')) return 'find';
        if (leaf.endsWith('/openssl/fe0930677973')) return 'openssl';
        return 'other';
      };
      for (const leaf of await discoverManuals(root)) {
        const loaded = await loadIR(root, leaf);
        let hashes = 0;
        for (const segment of loaded.ir.segments)
          for (const item of segment.protected)
            if (item.inline.tag === 'link' && decodeFragment(item.inline.href)) hashes++;
        if (!hashes) {
          if (!plainLeaf) plainLeaf = leaf;
          continue;
        }
        fragmentPages++;
        const html = await readFile(
          loaded.manifest.source.format === 'roff'
            ? join(leaf, 'parser', 'mandoc.html')
            : join(leaf, `source.${loaded.manifest.source.format}`),
          'utf8',
        );
        const parsed = parseManualHtml(
          html,
          loaded.ir.sourceSha256,
          loaded.manifest.source.origin,
          loaded.ir.extraction.selector,
        );
        const observed = parseManualHtml(
          html,
          loaded.ir.sourceSha256,
          loaded.manifest.source.origin,
          loaded.ir.extraction.selector,
          { direct() {}, range() {}, root() {} },
        );
        expect(stable(observed), leaf).toBe(stable(parsed));
        expect(stable(parsed.segments), leaf).toBe(stable(loaded.ir.segments));
        if (!leaf.includes('/swaks/swaks/'))
          expect(stable(parsed.blocks), leaf).toBe(stable(loaded.ir.blocks));
        const plan = resolveFragmentLinks(loaded.ir, loaded.manifest.source.origin, html);
        expect(plan.unmapped, leaf).toEqual([]);
        const family = familyOf(leaf);
        const count = families[family] ?? [0, 0, 0];
        for (const reason of plan.reasons.values()) {
          totals[reason]++;
          if (reason === 'positional') count[0]++;
          else if (reason === 'fold') count[1]++;
          else count[2]++;
        }
        families[family] = count;
        for (const segment of loaded.ir.segments)
          for (const item of segment.protected) {
            if (item.inline.tag !== 'link') continue;
            const fragment = decodeFragment(item.inline.href);
            if (!fragment) continue;
            const reason = plan.reasons.get(fragment);
            instances[reason ?? 'kept']++;
          }
        const translation = validateTranslation(
          loaded.ir,
          loaded.irSha256,
          JSON.parse(await readFile(join(leaf, 'translation', 'ja.json'), 'utf8')),
        );
        const markdown = renderMarkdown(loaded.manifest, loaded.ir, translation, html);
        const existing = await readFile(join(leaf, 'rendered', 'ja.md'), 'utf8');
        if (!plan.reasons.size && !plan.href.size && !plan.ids.size) {
          if (markdown !== existing)
            throw new Error(`${family} changed at ${firstDifference(existing, markdown)}`);
        } else {
          changedPages++;
          const left = neutralize(existing);
          const right = neutralize(markdown);
          if (left !== right)
            throw new Error(`${family} content changed at ${firstDifference(left, right)}`);
        }
        if (family === 'rfc') {
          expect(markdown).toContain('<dt id="AES">[AES]</dt>');
          expect(markdown).toContain('FIPS PUB 197');
        } else if (family === 'fhs') {
          expect(markdown).toContain('{#7-5--Acknowledgments}');
          expect(markdown).toContain('href="#7-5--Acknowledgments"');
          expect(markdown).toContain('謝辞');
          expect(markdown).not.toContain('href="#acknowledgments"');
        } else if (family === 'cut') {
          expect(markdown).toContain('id="index-_002d_002dbytes-5"');
          expect(markdown).toContain('-b byte-list');
        } else if (family === 'samba') {
          expect(markdown).toContain('id="BROWSEABLE"');
          expect(markdown).toContain('net view');
        } else if (family === 'mount.cifs') {
          expect(markdown).toContain('{#CACHE-COHERENCY}');
          expect(markdown).toContain('href="#CACHE-COHERENCY"');
          expect(markdown).toContain('キャッシュの一貫性');
          expect(markdown).not.toContain('href="#cache-coherency"');
        } else if (family === 'cifscreds') {
          expect(markdown).toContain('{#COMMANDS}');
          expect(markdown).toContain('href="#COMMANDS"');
        } else if (family === 'libressl') {
          expect(markdown).toContain('{#pkcs12}');
          expect(markdown).toContain('{#x509}');
          expect(markdown).toContain('href="#pkcs12"');
          expect(markdown).toContain('href="#x509"');
          expect(markdown).not.toContain('href="#PKCS12"');
          expect(markdown).not.toContain('href="#X509"');
        } else if (family === 'swaks') {
          expect(markdown).toContain('{#user-content-deprecations}');
          expect(markdown).toContain('href="#user-content-deprecations"');
          expect(markdown).toContain('id="CONFIGURATION-FILES"');
          expect(markdown).toContain('id="CONFIGURATION-ENVIRONMENT-VARIABLES"');
          expect(markdown).toContain('設定ファイル');
          expect(markdown).toContain('設定用の環境変数');
          expect(markdown).not.toContain('href="#DEPRECATIONS"');
        } else if (leaf.endsWith('/aws-ssm-describe-available-patches/df8e1bff7a9e')) {
          expect(markdown).toContain('**<code>PATCH_SET</code>');
          expect(markdown).not.toContain('href="#id');
        }
      }
      expect(fragmentPages).toBe(45);
      expect(changedPages).toBe(42);
      expect(families).toEqual(expected);
      expect(totals).toEqual({ positional: 2280, fold: 5, unlink: 86 });
      expect(instances).toEqual({ positional: 2822, fold: 7, unlink: 86, kept: 87 });
      const plain = await loadIR(root, plainLeaf);
      const plainTranslation = validateTranslation(
        plain.ir,
        plain.irSha256,
        JSON.parse(await readFile(join(plainLeaf, 'translation', 'ja.json'), 'utf8')),
      );
      const plainMarkdown = renderMarkdown(plain.manifest, plain.ir, plainTranslation);
      const plainExisting = await readFile(join(plainLeaf, 'rendered', 'ja.md'), 'utf8');
      if (plainMarkdown !== plainExisting)
        throw new Error(`plain page changed at ${firstDifference(plainExisting, plainMarkdown)}`);
    },
    { timeout: 120_000 },
  );

  test('keeps the same Swaks destinations for the saved IR and a fresh parse', async () => {
    const leaf = join(root, 'manuals/swaks/swaks/20240103.0/upstream/1/swaks/806746c4abf3');
    const loaded = await loadIR(root, leaf);
    const html = await readFile(join(leaf, 'source.html'), 'utf8');
    const reparsed = parseManualHtml(
      html,
      loaded.ir.sourceSha256,
      loaded.manifest.source.origin,
      loaded.ir.extraction.selector,
    );
    expect(reparsed.segments).toHaveLength(546);
    expect(stable(reparsed.segments)).toBe(stable(loaded.ir.segments));
    const destination = (ir: ManualIR) => {
      const plan = resolveFragmentLinks(ir, loaded.manifest.source.origin, html);
      const located = new Map<string, string>();
      const visit = (blocks: Block[], listKey: string) => {
        blocks.forEach((block, index) => {
          const slot = `${listKey}:${index}`;
          if (block.type === 'heading') located.set(slot, `heading:${block.anchor}`);
          else if (block.type === 'list') {
            block.items.forEach((item, itemIndex) => {
              visit(item, `${slot}:i${itemIndex}`);
            });
          } else if (block.type === 'definition') {
            block.entries.forEach((entry, entryIndex) => {
              located.set(`${slot}:t${entryIndex}`, `term:${entry.term}`);
              visit(entry.body, `${slot}:b${entryIndex}`);
            });
          } else if (block.type === 'table') {
            block.rows.forEach((row, rowIndex) => {
              row.forEach((cell, columnIndex) => {
                visit(cell, `${slot}:c${rowIndex}:${columnIndex}`);
              });
            });
          } else if (block.type === 'quote') visit(block.blocks, `${slot}:q`);
        });
      };
      visit(ir.blocks, 'r');
      return [...plan.reasons.keys()].sort().map((fragment) => {
        const canonical = plan.href.has(fragment) ? plan.href.get(fragment) : fragment;
        const byId = [...plan.ids].find(([, id]) => id === canonical)?.[0];
        const byHeading = [...located].find(([, label]) => label === `heading:${canonical}`)?.[0];
        const slot = byId ?? byHeading;
        return `${fragment}=${canonical}:${slot ? located.get(slot) : 'missing'}`;
      });
    };
    const saved = destination(loaded.ir);
    expect(destination(reparsed)).toEqual(saved);
    expect(saved).toEqual([
      'CONFIGURATION-ENVIRONMENT-VARIABLES=CONFIGURATION-ENVIRONMENT-VARIABLES:term:s0071',
      'CONFIGURATION-FILES=CONFIGURATION-FILES:term:s0060',
      'DEPRECATIONS=user-content-deprecations:heading:user-content-deprecations',
    ]);
  });
});
