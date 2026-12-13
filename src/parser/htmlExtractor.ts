import type { ElementNode } from '../types.js';

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

export interface RawElementNode {
  tag: string;
  id?: string;
  role?: string;
  classes: string[];
  textPreview?: string;
  children: RawElementNode[];
}

function splitClasses(raw: string): string[] {
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && !c.startsWith('${'));
}

function extractAttributes(attrString: string): {
  classes: string[];
  id?: string;
  role?: string;
} {
  const classes: string[] = [];
  let id: string | undefined;
  let role: string | undefined;

  // Match class="..." or className="..." or className={'...'} or className={`...`}
  const classRegex =
    /(?:^|\s)(?:class|className)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)\s*\})/g;
  let m: RegExpExecArray | null;
  while ((m = classRegex.exec(attrString)) !== null) {
    const val = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '';
    classes.push(...splitClasses(val));
  }

  const idMatch = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrString);
  if (idMatch) id = idMatch[1] ?? idMatch[2];

  const roleMatch = /(?:^|\s)role\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrString);
  if (roleMatch) role = roleMatch[1] ?? roleMatch[2];

  return { classes, id, role };
}

export function extractHtmlElements(input: string): RawElementNode[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  // Strip HTML comments and JSX comments
  const cleaned = trimmed
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

  // If no HTML tags exist at all, treat input as a raw Tailwind class list
  if (!/<[a-zA-Z][\w:-]*/.test(cleaned)) {
    const classes = splitClasses(cleaned);
    if (classes.length === 0) return [];
    return [{ tag: 'fragment', classes, children: [] }];
  }

  const roots: RawElementNode[] = [];
  const stack: RawElementNode[] = [];

  // Tokenize opening tags, closing tags, and text nodes
  const tokenRegex = /<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^<>]*?)?)\s*(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    const [, closeTag, openTag, attrString, selfCloseSlash, textChunk] = match;

    if (closeTag) {
      const target = closeTag.toLowerCase();
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === target) {
          stack.splice(i);
          break;
        }
      }
      continue;
    }

    if (openTag) {
      const tag = openTag.toLowerCase();
      const { classes, id, role } = extractAttributes(attrString ?? '');
      const node: RawElementNode = {
        tag,
        ...(id ? { id } : {}),
        ...(role ? { role } : {}),
        classes,
        children: [],
      };

      if (stack.length > 0) {
        stack[stack.length - 1].children.push(node);
      } else {
        roots.push(node);
      }

      const isSelfClosing = Boolean(selfCloseSlash) || VOID_TAGS.has(tag);
      if (!isSelfClosing) {
        stack.push(node);
      }
      continue;
    }

    if (textChunk && stack.length > 0) {
      const text = textChunk.replace(/\s+/g, ' ').trim();
      if (text) {
        const current = stack[stack.length - 1];
        if (!current.textPreview) {
          current.textPreview = text.length > 64 ? `${text.slice(0, 61)}...` : text;
        }
      }
    }
  }

  return roots;
}

export function flattenElementClasses(nodes: ElementNode[]): string[] {
  const out: string[] = [];
  const walk = (list: ElementNode[]): void => {
    for (const node of list) {
      out.push(...node.classes);
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}
