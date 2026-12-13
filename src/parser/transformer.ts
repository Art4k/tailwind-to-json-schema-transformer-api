import type {
  DtcgTokenTree,
  ElementNode,
  FlatDesignTokens,
  OutputFormat,
  ParsedClass,
  TransformOptions,
  TransformResult,
} from '../types.js';
import { resolveTailwindClass } from './classResolver.js';
import { extractHtmlElements, type RawElementNode } from './htmlExtractor.js';
import { TAILWIND_BREAKPOINTS } from './palette.js';

export const ENGINE_NAME = 'tailwind-to-json-schema-transformer';
export const ENGINE_VERSION = '1.0.0';

/**
 * Pure TypeScript deterministic 64-bit hash (two 32-bit FNV-1a lanes)
 * Works identically in Node.js, Vercel Edge, and browser environments.
 */
export function deterministicHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i & 0xff) << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function hydrateAst(rawNodes: RawElementNode[]): ElementNode[] {
  return rawNodes.map((raw) => ({
    tag: raw.tag,
    ...(raw.id ? { id: raw.id } : {}),
    ...(raw.role ? { role: raw.role } : {}),
    classes: raw.classes,
    tokens: raw.classes.map(resolveTailwindClass),
    ...(raw.textPreview ? { textPreview: raw.textPreview } : {}),
    children: hydrateAst(raw.children),
  }));
}

function countElements(nodes: ElementNode[]): number {
  let count = 0;
  for (const n of nodes) {
    count += 1 + countElements(n.children);
  }
  return count;
}

function collectAllTokens(nodes: ElementNode[]): ParsedClass[] {
  const list: ParsedClass[] = [];
  const walk = (arr: ElementNode[]): void => {
    for (const node of arr) {
      list.push(...node.tokens);
      walk(node.children);
    }
  };
  walk(nodes);
  return list;
}

function sanitizeCssVarName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function buildFlatTokens(parsed: ParsedClass[]): FlatDesignTokens {
  const tokens: FlatDesignTokens = {
    colors: {},
    typography: {
      fontFamily: {},
      fontSize: {},
      fontWeight: {},
      lineHeight: {},
      letterSpacing: {},
      other: {},
    },
    spacing: {},
    sizing: {},
    radii: {},
    borders: {},
    shadows: {},
    effects: {},
    layout: {},
    transitions: {},
    responsiveBreakpoints: [],
    stateVariants: [],
  };

  const breakpointSet = new Set<string>();
  const stateSet = new Set<string>();

  for (const t of parsed) {
    if (t.responsive) breakpointSet.add(t.responsive);
    for (const st of t.states) stateSet.add(st);

    if (t.category === 'unrecognized') continue;

    const variantPrefix = t.variants.length > 0 ? `${t.variants.join(':')}:` : '';
    const key = `${variantPrefix}${t.tokenKey}`;

    switch (t.category) {
      case 'color':
        tokens.colors[key] = String(t.resolvedValue);
        break;
      case 'typography':
        if (t.property === 'fontFamily') {
          tokens.typography.fontFamily[key] = String(t.resolvedValue);
        } else if (t.property === 'fontSize' && typeof t.resolvedValue === 'object') {
          const obj = t.resolvedValue as { size: string; lineHeight?: string };
          tokens.typography.fontSize[key] = obj;
        } else if (t.property === 'fontWeight') {
          tokens.typography.fontWeight[key] = Number(t.resolvedValue);
        } else if (t.property === 'lineHeight') {
          tokens.typography.lineHeight[key] = String(t.resolvedValue);
        } else if (t.property === 'letterSpacing') {
          tokens.typography.letterSpacing[key] = String(t.resolvedValue);
        } else {
          tokens.typography.other[key] = String(t.resolvedValue);
        }
        break;
      case 'spacing':
        tokens.spacing[key] = String(t.resolvedValue);
        break;
      case 'sizing':
        tokens.sizing[key] = String(t.resolvedValue);
        break;
      case 'radius':
        tokens.radii[key] = String(t.resolvedValue);
        break;
      case 'border':
        tokens.borders[key] = String(t.resolvedValue);
        break;
      case 'shadow':
        tokens.shadows[key] = String(t.resolvedValue);
        break;
      case 'effect':
      case 'interactivity':
        tokens.effects[key] = String(t.resolvedValue);
        break;
      case 'layout':
        tokens.layout[key] = String(t.resolvedValue);
        break;
      case 'transition':
        tokens.transitions[key] = String(t.resolvedValue);
        break;
    }
  }

  tokens.responsiveBreakpoints = Array.from(breakpointSet);
  tokens.stateVariants = Array.from(stateSet);
  return tokens;
}

function buildDtcgTree(flat: FlatDesignTokens): DtcgTokenTree {
  const dtcg: DtcgTokenTree = {};

  if (Object.keys(flat.colors).length > 0) {
    const group: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.colors)) {
      group[k] = { $value: v, $type: 'color', $description: `Extracted Tailwind color token (${k})` };
    }
    dtcg.color = group;
  }

  const typoGroup: DtcgTokenTree = {};
  if (Object.keys(flat.typography.fontFamily).length > 0) {
    const fg: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.typography.fontFamily)) {
      fg[k] = { $value: v, $type: 'fontFamily' };
    }
    typoGroup.fontFamily = fg;
  }
  if (Object.keys(flat.typography.fontSize).length > 0) {
    const sg: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.typography.fontSize)) {
      sg[k] = {
        $value: v.size,
        $type: 'dimension',
        ...(v.lineHeight ? { $description: `Default line-height: ${v.lineHeight}` } : {}),
      };
    }
    typoGroup.fontSize = sg;
  }
  if (Object.keys(flat.typography.fontWeight).length > 0) {
    const wg: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.typography.fontWeight)) {
      wg[k] = { $value: v, $type: 'fontWeight' };
    }
    typoGroup.fontWeight = wg;
  }
  if (Object.keys(flat.typography.lineHeight).length > 0) {
    const lg: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.typography.lineHeight)) {
      lg[k] = { $value: v, $type: 'dimension' };
    }
    typoGroup.lineHeight = lg;
  }
  if (Object.keys(flat.typography.letterSpacing).length > 0) {
    const lsg: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.typography.letterSpacing)) {
      lsg[k] = { $value: v, $type: 'dimension' };
    }
    typoGroup.letterSpacing = lsg;
  }
  if (Object.keys(typoGroup).length > 0) {
    dtcg.typography = typoGroup;
  }

  if (Object.keys(flat.spacing).length > 0) {
    const group: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.spacing)) {
      group[k] = { $value: v, $type: 'dimension' };
    }
    dtcg.spacing = group;
  }

  if (Object.keys(flat.sizing).length > 0) {
    const group: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.sizing)) {
      group[k] = { $value: v, $type: 'dimension' };
    }
    dtcg.sizing = group;
  }

  if (Object.keys(flat.radii).length > 0) {
    const group: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.radii)) {
      group[k] = { $value: v, $type: 'dimension' };
    }
    dtcg.borderRadius = group;
  }

  if (Object.keys(flat.shadows).length > 0) {
    const group: DtcgTokenTree = {};
    for (const [k, v] of Object.entries(flat.shadows)) {
      group[k] = { $value: v, $type: 'shadow' };
    }
    dtcg.shadow = group;
  }

  if (flat.responsiveBreakpoints.length > 0) {
    const bpGroup: DtcgTokenTree = {};
    for (const bp of flat.responsiveBreakpoints) {
      if (TAILWIND_BREAKPOINTS[bp]) {
        bpGroup[bp] = { $value: TAILWIND_BREAKPOINTS[bp], $type: 'dimension' };
      }
    }
    if (Object.keys(bpGroup).length > 0) {
      dtcg.breakpoints = bpGroup;
    }
  }

  return dtcg;
}

function buildJsonSchema(flat: FlatDesignTokens, title: string): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  const addStringMapGroup = (groupName: string, map: Record<string, string>, desc: string): void => {
    const entries = Object.entries(map);
    if (entries.length === 0) return;
    const groupProps: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      groupProps[k] = {
        type: 'string',
        default: v,
        examples: [v],
      };
    }
    properties[groupName] = {
      type: 'object',
      description: desc,
      properties: groupProps,
      required: entries.map(([k]) => k),
      additionalProperties: false,
    };
    required.push(groupName);
  };

  addStringMapGroup('colors', flat.colors, 'Resolved color tokens extracted from Tailwind utilities');
  addStringMapGroup('spacing', flat.spacing, 'Spacing tokens (padding, margin, gap, inset)');
  addStringMapGroup('sizing', flat.sizing, 'Width, height, and max/min dimension tokens');
  addStringMapGroup('radii', flat.radii, 'Border radius tokens');
  addStringMapGroup('borders', flat.borders, 'Border width, style, and ring tokens');
  addStringMapGroup('shadows', flat.shadows, 'Elevation and box-shadow tokens');
  addStringMapGroup('layout', flat.layout, 'Display, flex, grid, and positioning tokens');
  addStringMapGroup('effects', flat.effects, 'Opacity, blur, transform, and interactivity tokens');
  addStringMapGroup('transitions', flat.transitions, 'Motion duration, easing, and animation tokens');

  // Typography object schema
  const typoProps: Record<string, unknown> = {};
  if (Object.keys(flat.typography.fontFamily).length > 0) {
    typoProps.fontFamily = {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(flat.typography.fontFamily).map(([k, v]) => [k, { type: 'string', default: v }]),
      ),
    };
  }
  if (Object.keys(flat.typography.fontSize).length > 0) {
    typoProps.fontSize = {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(flat.typography.fontSize).map(([k, v]) => [
          k,
          {
            type: 'object',
            properties: {
              size: { type: 'string', default: v.size },
              ...(v.lineHeight ? { lineHeight: { type: 'string', default: v.lineHeight } } : {}),
            },
            required: ['size'],
          },
        ]),
      ),
    };
  }
  if (Object.keys(flat.typography.fontWeight).length > 0) {
    typoProps.fontWeight = {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(flat.typography.fontWeight).map(([k, v]) => [k, { type: 'integer', default: v }]),
      ),
    };
  }
  if (Object.keys(typoProps).length > 0) {
    properties.typography = {
      type: 'object',
      description: 'Typography design tokens',
      properties: typoProps,
    };
    required.push('typography');
  }

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title,
    type: 'object',
    description: 'Auto-generated Design System JSON Schema from Tailwind CSS HTML/JSX snippet',
    properties,
    required,
    additionalProperties: false,
  };
}

function buildCssVariables(flat: FlatDesignTokens): string {
  const lines: string[] = [':root {'];
  const emit = (prefix: string, map: Record<string, string>): void => {
    for (const [k, v] of Object.entries(map)) {
      lines.push(`  --ds-${prefix}-${sanitizeCssVarName(k)}: ${v};`);
    }
  };
  emit('color', flat.colors);
  emit('space', flat.spacing);
  emit('size', flat.sizing);
  emit('radius', flat.radii);
  emit('shadow', flat.shadows);
  for (const [k, v] of Object.entries(flat.typography.fontSize)) {
    lines.push(`  --ds-text-${sanitizeCssVarName(k)}: ${v.size};`);
  }
  for (const [k, v] of Object.entries(flat.typography.fontWeight)) {
    lines.push(`  --ds-font-weight-${sanitizeCssVarName(k)}: ${v};`);
  }
  lines.push('}');
  return lines.join('\n');
}

function countFlatTokens(flat: FlatDesignTokens): number {
  return (
    Object.keys(flat.colors).length +
    Object.keys(flat.typography.fontFamily).length +
    Object.keys(flat.typography.fontSize).length +
    Object.keys(flat.typography.fontWeight).length +
    Object.keys(flat.typography.lineHeight).length +
    Object.keys(flat.typography.letterSpacing).length +
    Object.keys(flat.typography.other).length +
    Object.keys(flat.spacing).length +
    Object.keys(flat.sizing).length +
    Object.keys(flat.radii).length +
    Object.keys(flat.borders).length +
    Object.keys(flat.shadows).length +
    Object.keys(flat.effects).length +
    Object.keys(flat.layout).length +
    Object.keys(flat.transitions).length
  );
}

export function transformTailwindToJson(
  htmlSnippet: string,
  options: TransformOptions = {},
): TransformResult {
  const format: OutputFormat = options.format ?? 'full';
  const includeAst = options.includeAst ?? format === 'full';
  const includeCssVariables = options.includeCssVariables ?? format === 'full';
  const includeUnrecognized = options.includeUnrecognized ?? true;
  const schemaTitle = options.schemaTitle ?? 'TailwindDesignSystemTokens';

  const rawAst = extractHtmlElements(htmlSnippet);
  const ast = hydrateAst(rawAst);
  const allTokens = collectAllTokens(ast);

  const uniqueClassSet = new Set(allTokens.map((t) => t.raw));
  const uniqueResolved: ParsedClass[] = [];
  const unrecognizedSet = new Set<string>();
  const seen = new Set<string>();

  for (const token of allTokens) {
    if (seen.has(token.raw)) continue;
    seen.add(token.raw);
    if (token.category === 'unrecognized') {
      unrecognizedSet.add(token.raw);
    } else {
      uniqueResolved.push(token);
    }
  }

  const flatTokens = buildFlatTokens(uniqueResolved);
  const dtcg = buildDtcgTree(flatTokens);
  const jsonSchema = buildJsonSchema(flatTokens, schemaTitle);
  const cssVariables = buildCssVariables(flatTokens);

  const uniqueClasses = uniqueClassSet.size;
  const resolvedClasses = uniqueResolved.length;
  const unrecognizedClasses = unrecognizedSet.size;
  const coveragePercent =
    uniqueClasses === 0 ? 100 : Number(((resolvedClasses / uniqueClasses) * 100).toFixed(1));

  const hash = deterministicHash(
    JSON.stringify({ htmlSnippet, format, includeAst, includeCssVariables, schemaTitle }),
  );

  const result: TransformResult = {
    meta: {
      engine: ENGINE_NAME,
      version: ENGINE_VERSION,
      hash,
      format,
      generatedAt: new Date().toISOString(),
    },
    stats: {
      elementCount: countElements(ast),
      totalClasses: allTokens.length,
      uniqueClasses,
      resolvedClasses,
      unrecognizedClasses,
      coveragePercent,
      tokenCount: countFlatTokens(flatTokens),
    },
  };

  if (format === 'full' || format === 'tokens') {
    result.tokens = flatTokens;
  }
  if (format === 'full' || format === 'dtcg') {
    result.dtcg = dtcg;
  }
  if (format === 'full' || format === 'schema') {
    result.jsonSchema = jsonSchema;
  }
  if (includeCssVariables) {
    result.cssVariables = cssVariables;
  }
  if (includeAst) {
    result.ast = ast;
  }
  if (includeUnrecognized && unrecognizedSet.size > 0) {
    result.unrecognized = Array.from(unrecognizedSet);
  }

  return result;
}
