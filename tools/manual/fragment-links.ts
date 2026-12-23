import { parseManualHtml, type ParseAnchorObserver } from './parse';
import type { Block, ManualIR, Segment } from './schema';

export type FragmentReason = 'positional' | 'fold' | 'unlink';
export type FragmentPlan = {
  href: ReadonlyMap<string, string | null>;
  ids: ReadonlyMap<string, string>;
  reasons: ReadonlyMap<string, FragmentReason>;
  unmapped: readonly string[];
};

const emptyPlan: FragmentPlan = {
  href: new Map(),
  ids: new Map(),
  reasons: new Map(),
  unmapped: [],
};
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:~-]{0,199}$/;
const reservedIds = new Set(['_top']);

export function decodeFragment(href: string): string | undefined {
  if (!href.startsWith('#') || href.length < 2) return undefined;
  const raw = href.slice(1);
  if (!raw.trim() || /\s/.test(raw)) return undefined;
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.trim() ? decoded : undefined;
  } catch {
    return raw;
  }
}
export function manualHasFragmentLinks(ir: ManualIR): boolean {
  for (const segment of ir.segments)
    for (const item of segment.protected)
      if (item.inline.tag === 'link' && decodeFragment(item.inline.href)) return true;
  return false;
}

type DomNode = {
  tagName?: string;
  textContent: string | null;
  parentElement: DomNode | null;
  nextElementSibling: DomNode | null;
  getAttribute: (name: string) => string | null;
  querySelectorAll: (selector: string) => ArrayLike<DomNode>;
};
type Found = { kind: 'one'; node: DomNode } | { kind: 'none' } | { kind: 'ambiguous' };
type Binding = { fragment: string; slot: string; own: boolean; reason: FragmentReason };

const isSafeId = (id: string) => SAFE_ID.test(id) && !reservedIds.has(id);
const headingKey = (value: string) => {
  const lower = value.toLowerCase();
  const prefix = 'user-content-';
  return lower.startsWith(prefix) ? lower.slice(prefix.length) : lower;
};
const termKey = (value: string) =>
  value
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase();
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(
      Object.keys(item)
        .sort()
        .map((key) => [key, item[key]]),
    );
  });
const visibleText = (segment: Segment | undefined) => {
  if (!segment) return '';
  let text = segment.text;
  for (const item of segment.protected) {
    const inline = item.inline;
    const replacement = 'text' in inline ? inline.text : '';
    text = text.split(item.token).join(replacement);
  }
  return text;
};
const allocate = (base: string, used: Set<string>) => {
  const stem = isSafeId(base) ? base : 'ref';
  for (let index = 2; index < 10000; index++) {
    const candidate = index === 2 && isSafeId(stem) && !used.has(stem) ? stem : `${stem}-${index}`;
    if (candidate === stem && index !== 2) continue;
    if (!used.has(candidate) && isSafeId(candidate)) return candidate;
  }
  throw new Error('Unable to allocate a non-colliding manual fragment id.');
};

function indexDocument(ir: ManualIR) {
  const segments = new Map(ir.segments.map((segment) => [segment.id, segment]));
  const headings = new Map<string, string>();
  const terms: { slot: string; label: string }[] = [];
  const visit = (blocks: Block[], listKey: string) => {
    blocks.forEach((block, index) => {
      const slot = `${listKey}:${index}`;
      if (block.type === 'heading') headings.set(slot, block.anchor);
      else if (block.type === 'list')
        block.items.forEach((item, itemIndex) => {
          visit(item, `${slot}:i${itemIndex}`);
        });
      else if (block.type === 'definition') {
        block.entries.forEach((entry, entryIndex) => {
          terms.push({
            slot: `${slot}:t${entryIndex}`,
            label: visibleText(segments.get(entry.term)),
          });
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
  return { headings, terms };
}

function sameStructure(parsed: ManualIR, saved: ManualIR) {
  return (
    stable(parsed.segments) === stable(saved.segments) &&
    stable(parsed.blocks) === stable(saved.blocks)
  );
}

function locateFragments(root: DomNode) {
  const found = new Map<string, Found>();
  const consider = (key: string | null, node: DomNode) => {
    if (!key) return;
    const previous = found.get(key);
    if (!previous) found.set(key, { kind: 'one', node });
    else if (previous.kind === 'one' && previous.node !== node)
      found.set(key, { kind: 'ambiguous' });
  };
  // The selected root is not included in its own querySelectorAll result.
  const nodes = [root, ...Array.from(root.querySelectorAll('[id], a[name], span[name]'))];
  for (const node of nodes) {
    consider(node.getAttribute('id'), node);
    if (node.tagName === 'A' || node.tagName === 'SPAN') consider(node.getAttribute('name'), node);
  }
  return found;
}

function isEmptyAnchor(node: DomNode) {
  return (node.tagName === 'A' || node.tagName === 'SPAN') && !(node.textContent ?? '').trim();
}

export function resolveFragmentLinks(
  ir: ManualIR,
  origin: string,
  sourceHtml?: string,
): FragmentPlan {
  const fragments = new Set<string>();
  for (const segment of ir.segments)
    for (const item of segment.protected)
      if (item.inline.tag === 'link') {
        const fragment = decodeFragment(item.inline.href);
        if (fragment) fragments.add(fragment);
      }
  if (!fragments.size) return emptyPlan;
  const indexed = indexDocument(ir);
  const direct = new Map<object, string>();
  const ranged = new Map<object, string>();
  let root: DomNode | undefined;
  let structureMatches = false;
  if (sourceHtml) {
    const observer: ParseAnchorObserver = {
      direct(node, slot) {
        if (!direct.has(node)) direct.set(node, slot);
      },
      range(node, slot) {
        if (!ranged.has(node)) ranged.set(node, slot);
      },
      root(node) {
        // The observer receives the selected linkedom element. NodeLike omits its links.
        root = node as unknown as DomNode;
      },
    };
    const parsed = parseManualHtml(
      sourceHtml,
      ir.sourceSha256,
      origin,
      ir.extraction.selector,
      observer,
    );
    structureMatches = sameStructure(parsed, ir);
  }
  const locations = root ? locateFragments(root) : new Map<string, Found>();
  const resolveNode = (node: DomNode, seen = new Set<DomNode>()): string | undefined => {
    if (seen.has(node)) return undefined;
    seen.add(node);
    const own = direct.get(node);
    if (own) return own;
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const slot = direct.get(parent);
      if (slot) return slot;
    }
    if (isEmptyAnchor(node) && node.nextElementSibling)
      return resolveNode(node.nextElementSibling, seen);
    return ranged.get(node);
  };
  const bindings: Binding[] = [];
  const missing: string[] = [];
  const unmapped: string[] = [];
  if (structureMatches) {
    for (const fragment of fragments) {
      const located = locations.get(fragment) ?? { kind: 'none' as const };
      if (located.kind === 'none') {
        missing.push(fragment);
        continue;
      }
      if (located.kind === 'ambiguous') {
        unmapped.push(fragment);
        continue;
      }
      const slot = resolveNode(located.node);
      if (!slot) {
        unmapped.push(fragment);
        continue;
      }
      bindings.push({
        fragment,
        slot,
        own: direct.get(located.node) === slot,
        reason: 'positional',
      });
    }
  } else missing.push(...fragments);
  const bound = new Set(bindings.map((item) => item.fragment));
  const foldCandidates = structureMatches ? missing : [...fragments];
  const stillMissing: string[] = [];
  for (const fragment of foldCandidates) {
    if (bound.has(fragment)) continue;
    const headings = [...indexed.headings].filter(
      ([, anchor]) => headingKey(anchor) === headingKey(fragment),
    );
    const terms = indexed.terms.filter(
      (term) => term.label.trim() && termKey(term.label) === termKey(fragment),
    );
    if (headings.length === 1 && terms.length === 0) {
      bindings.push({ fragment, slot: headings[0][0], own: false, reason: 'fold' });
      continue;
    }
    if (terms.length === 1 && headings.length === 0) {
      bindings.push({ fragment, slot: terms[0].slot, own: true, reason: 'fold' });
      continue;
    }
    if (
      structureMatches &&
      missing.includes(fragment) &&
      headings.length === 0 &&
      terms.length === 0
    )
      stillMissing.push(fragment);
  }
  const groups = new Map<string, Binding[]>();
  for (const binding of bindings) {
    const group = groups.get(binding.slot) ?? [];
    group.push(binding);
    groups.set(binding.slot, group);
  }
  const used = new Set<string>([...indexed.headings.values(), ...reservedIds]);
  const href = new Map<string, string | null>();
  const ids = new Map<string, string>();
  const reasons = new Map<string, FragmentReason>();
  for (const [slot, group] of groups) {
    const headingAnchor = indexed.headings.get(slot);
    let canonical = headingAnchor;
    if (!canonical) {
      const preferred =
        group.find((item) => item.own && isSafeId(item.fragment) && !used.has(item.fragment)) ??
        group.find((item) => isSafeId(item.fragment) && !used.has(item.fragment));
      canonical = preferred ? preferred.fragment : allocate(group[0]?.fragment ?? 'ref', used);
      ids.set(slot, canonical);
      used.add(canonical);
    }
    for (const item of group) {
      if (item.fragment === canonical && headingAnchor) continue;
      reasons.set(item.fragment, item.reason);
      if (item.fragment !== canonical) href.set(item.fragment, canonical);
    }
  }
  for (const fragment of stillMissing) {
    if (reasons.has(fragment) || href.has(fragment)) continue;
    reasons.set(fragment, 'unlink');
    href.set(fragment, null);
  }
  if (!href.size && !ids.size && !reasons.size && !unmapped.length) return emptyPlan;
  return { href, ids, reasons, unmapped };
}
