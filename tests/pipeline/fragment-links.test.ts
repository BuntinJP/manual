import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { loadIR, renderMarkdown } from '../../tools/manual/core';
import { resolveFragmentLinks } from '../../tools/manual/fragment-links';
import { parseManualHtml } from '../../tools/manual/parse';
import type { Manifest, ManualIR, Translation } from '../../tools/manual/schema';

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
    const longId = 'x'.repeat(200);
    const long = render(
      `<main><h2>${longId}</h2><p id="${longId}">Paragraph</p><p><a href="#${longId}">jump</a></p></main>`,
    );
    const shortened = `${longId.slice(0, 198)}-2`;
    expect(long).toContain(`{#${longId}}`);
    expect(long).toContain(`<p id="${shortened}">Paragraph</p>`);
    expect(long).toContain(`href="#${shortened}"`);
    expect(long).not.toContain(`href="#${longId}"`);
    const reserved = render('<main><p id="_top">Start</p><p><a href="#_top">top</a></p></main>');
    expect(reserved).toContain('Start');
    expect(reserved).not.toContain('id="_top"');
    expect(reserved).not.toContain('href="#_top"');
    expect(reserved).toContain('<p id="ref">Start</p>');
    expect(reserved).toContain('href="#ref"');
    const search = render(
      '<main><p id="command-query">Query</p><p><a href="#command-query">go</a></p><p id="starlight__on-this-page">Toc</p><p><a href="#starlight__on-this-page">toc</a></p></main>',
    );
    expect(search).toContain('Query');
    expect(search).toContain('Toc');
    expect(search).not.toContain('id="command-query"');
    expect(search).not.toContain('href="#command-query"');
    expect(search).not.toContain('id="starlight__on-this-page"');
    expect(search).not.toContain('href="#starlight__on-this-page"');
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
    expect(isDeepStrictEqual(observed, plain)).toBe(true);
  });

  test('reparses an automatic legacy manual without using the recorded selector name', () => {
    const html =
      '<pre><b>NAME</b>\nsee <a href="#SYNOPSIS">link</a>\n<b>SYNOPSIS</b>\ncommand</pre>';
    const ir = parseManualHtml(html, manifest.source.sha256, manifest.source.origin);
    expect(ir.extraction.selector).toBe('pre:has(a[name], a[id])');
    expect(manifest.extraction.selector).toBeUndefined();
    const output = render(html);
    expect(output).toContain('{#SYNOPSIS}');
    expect(output).toContain('href="#SYNOPSIS"');
    expect(output).toContain('>link</a>');
    const recorded = resolveFragmentLinks(ir, manifest.source.origin, html, ir.extraction.selector);
    const synopsis = recorded.href.has('SYNOPSIS') ? recorded.href.get('SYNOPSIS') : 'SYNOPSIS';
    expect(synopsis).toBe('SYNOPSIS');
    const rendered = renderMarkdown(
      { ...manifest, extraction: { selector: ir.extraction.selector } },
      ir,
      translate(ir),
      html,
    );
    expect(rendered).toContain('>link</a>');
    expect(rendered).toContain('SYNOPSIS');
  });

  test('keeps the same Swaks destinations for the saved IR and a fresh parse', async () => {
    const leaf = join(root, 'manuals/swaks/swaks/20240103.0/upstream/1/swaks/806746c4abf3');
    const loaded = await loadIR(root, leaf);
    const html = await readFile(join(leaf, 'source.html'), 'utf8');
    const reparsed = parseManualHtml(
      html,
      loaded.ir.sourceSha256,
      loaded.manifest.source.origin,
      loaded.manifest.extraction.selector,
    );
    expect(isDeepStrictEqual(reparsed.segments, loaded.ir.segments)).toBe(true);
    const translation = translate(loaded.ir);
    const markers = [
      'href="#user-content-deprecations"',
      'id="CONFIGURATION-FILES"',
      'id="CONFIGURATION-ENVIRONMENT-VARIABLES"',
    ];
    for (const ir of [loaded.ir, reparsed]) {
      const markdown = renderMarkdown(loaded.manifest, ir, translation, html);
      for (const marker of markers) expect(markdown).toContain(marker);
    }
  });
});
