import type { ParsedClass } from '../types.js';
import {
  TAILWIND_BLUR,
  TAILWIND_BORDER_RADIUS,
  TAILWIND_BOX_SHADOW,
  TAILWIND_BREAKPOINTS,
  TAILWIND_EASING,
  TAILWIND_FONT_FAMILY,
  TAILWIND_FONT_SIZE,
  TAILWIND_FONT_WEIGHT,
  TAILWIND_LETTER_SPACING,
  TAILWIND_LINE_HEIGHT,
  TAILWIND_MAX_WIDTH,
  resolveColorValue,
  resolveSpacingValue,
} from './palette.js';

function splitVariants(rawClass: string): { variants: string[]; utility: string } {
  const variants: string[] = [];
  let bracketDepth = 0;
  let current = '';

  for (let i = 0; i < rawClass.length; i++) {
    const ch = rawClass[i];
    if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;

    if (ch === ':' && bracketDepth === 0) {
      variants.push(current);
      current = '';
    } else {
      current += ch;
    }
  }

  return { variants, utility: current };
}

const DISPLAY_MAP: Record<string, string> = {
  block: 'block',
  'inline-block': 'inline-block',
  inline: 'inline',
  flex: 'flex',
  'inline-flex': 'inline-flex',
  grid: 'grid',
  'inline-grid': 'inline-grid',
  table: 'table',
  contents: 'contents',
  hidden: 'none',
};

const POSITION_MAP: Record<string, string> = {
  static: 'static',
  fixed: 'fixed',
  absolute: 'absolute',
  relative: 'relative',
  sticky: 'sticky',
};

const FLEX_DIR_MAP: Record<string, string> = {
  'flex-row': 'row',
  'flex-row-reverse': 'row-reverse',
  'flex-col': 'column',
  'flex-col-reverse': 'column-reverse',
};

const FLEX_WRAP_MAP: Record<string, string> = {
  'flex-wrap': 'wrap',
  'flex-wrap-reverse': 'wrap-reverse',
  'flex-nowrap': 'nowrap',
};

const JUSTIFY_MAP: Record<string, string> = {
  'justify-normal': 'normal',
  'justify-start': 'flex-start',
  'justify-end': 'flex-end',
  'justify-center': 'center',
  'justify-between': 'space-between',
  'justify-around': 'space-around',
  'justify-evenly': 'space-evenly',
  'justify-stretch': 'stretch',
};

const ITEMS_MAP: Record<string, string> = {
  'items-start': 'flex-start',
  'items-end': 'flex-end',
  'items-center': 'center',
  'items-baseline': 'baseline',
  'items-stretch': 'stretch',
};

const TEXT_ALIGN_MAP: Record<string, string> = {
  'text-left': 'left',
  'text-center': 'center',
  'text-right': 'right',
  'text-justify': 'justify',
  'text-start': 'start',
  'text-end': 'end',
};

const TEXT_TRANSFORM_MAP: Record<string, string> = {
  uppercase: 'uppercase',
  lowercase: 'lowercase',
  capitalize: 'capitalize',
  'normal-case': 'none',
};

const TEXT_DECORATION_MAP: Record<string, string> = {
  underline: 'underline',
  overline: 'overline',
  'line-through': 'line-through',
  'no-underline': 'none',
};

const OVERFLOW_MAP: Record<string, [string, string]> = {
  'overflow-auto': ['overflow', 'auto'],
  'overflow-hidden': ['overflow', 'hidden'],
  'overflow-clip': ['overflow', 'clip'],
  'overflow-visible': ['overflow', 'visible'],
  'overflow-scroll': ['overflow', 'scroll'],
  'overflow-x-auto': ['overflow-x', 'auto'],
  'overflow-x-hidden': ['overflow-x', 'hidden'],
  'overflow-y-auto': ['overflow-y', 'auto'],
  'overflow-y-hidden': ['overflow-y', 'hidden'],
};

const SPACING_PREFIX_MAP: Record<string, { prop: string; css: string }> = {
  p: { prop: 'padding', css: 'padding' },
  px: { prop: 'paddingX', css: 'padding-inline' },
  py: { prop: 'paddingY', css: 'padding-block' },
  pt: { prop: 'paddingTop', css: 'padding-top' },
  pr: { prop: 'paddingRight', css: 'padding-right' },
  pb: { prop: 'paddingBottom', css: 'padding-bottom' },
  pl: { prop: 'paddingLeft', css: 'padding-left' },
  ps: { prop: 'paddingStart', css: 'padding-inline-start' },
  pe: { prop: 'paddingEnd', css: 'padding-inline-end' },
  m: { prop: 'margin', css: 'margin' },
  mx: { prop: 'marginX', css: 'margin-inline' },
  my: { prop: 'marginY', css: 'margin-block' },
  mt: { prop: 'marginTop', css: 'margin-top' },
  mr: { prop: 'marginRight', css: 'margin-right' },
  mb: { prop: 'marginBottom', css: 'margin-bottom' },
  ml: { prop: 'marginLeft', css: 'margin-left' },
  ms: { prop: 'marginStart', css: 'margin-inline-start' },
  me: { prop: 'marginEnd', css: 'margin-inline-end' },
  gap: { prop: 'gap', css: 'gap' },
  'gap-x': { prop: 'columnGap', css: 'column-gap' },
  'gap-y': { prop: 'rowGap', css: 'row-gap' },
  'space-x': { prop: 'spaceX', css: 'column-gap' },
  'space-y': { prop: 'spaceY', css: 'row-gap' },
  inset: { prop: 'inset', css: 'inset' },
  'inset-x': { prop: 'insetX', css: 'inset-inline' },
  'inset-y': { prop: 'insetY', css: 'inset-block' },
  top: { prop: 'top', css: 'top' },
  right: { prop: 'right', css: 'right' },
  bottom: { prop: 'bottom', css: 'bottom' },
  left: { prop: 'left', css: 'left' },
};

const COLOR_PREFIX_MAP: Record<string, { prop: string; css: string; prefix: string }> = {
  bg: { prop: 'backgroundColor', css: 'background-color', prefix: 'bg' },
  text: { prop: 'textColor', css: 'color', prefix: 'text' },
  border: { prop: 'borderColor', css: 'border-color', prefix: 'border' },
  ring: { prop: 'ringColor', css: '--tw-ring-color', prefix: 'ring' },
  outline: { prop: 'outlineColor', css: 'outline-color', prefix: 'outline' },
  fill: { prop: 'fill', css: 'fill', prefix: 'fill' },
  stroke: { prop: 'stroke', css: 'stroke', prefix: 'stroke' },
  accent: { prop: 'accentColor', css: 'accent-color', prefix: 'accent' },
  decoration: { prop: 'textDecorationColor', css: 'text-decoration-color', prefix: 'decoration' },
  from: { prop: 'gradientFrom', css: '--tw-gradient-from', prefix: 'gradient-from' },
  via: { prop: 'gradientVia', css: '--tw-gradient-via', prefix: 'gradient-via' },
  to: { prop: 'gradientTo', css: '--tw-gradient-to', prefix: 'gradient-to' },
  shadow: { prop: 'shadowColor', css: '--tw-shadow-color', prefix: 'shadow' },
};

export function resolveTailwindClass(rawInput: string): ParsedClass {
  const raw = rawInput.trim();
  const { variants, utility: utilWithBang } = splitVariants(raw);

  let important = false;
  let utility = utilWithBang;
  if (utility.startsWith('!')) {
    important = true;
    utility = utility.slice(1);
  } else if (utility.endsWith('!')) {
    important = true;
    utility = utility.slice(0, -1);
  }

  let negative = false;
  if (utility.startsWith('-')) {
    negative = true;
    utility = utility.slice(1);
  }

  const responsive = variants.find((v) => v in TAILWIND_BREAKPOINTS);
  const states = variants.filter((v) => !(v in TAILWIND_BREAKPOINTS));

  const make = (
    category: ParsedClass['category'],
    property: string,
    tokenKey: string,
    cssProperty: string,
    cssValue: string,
    resolvedValue: ParsedClass['resolvedValue'],
    dtcgType: ParsedClass['dtcgType'],
  ): ParsedClass => ({
    raw,
    variants,
    ...(responsive ? { responsive } : {}),
    states,
    important,
    negative,
    utility,
    category,
    property,
    tokenKey,
    cssProperty,
    cssValue,
    resolvedValue,
    dtcgType,
  });

  // 1. Exact layout & typography keywords
  if (utility in DISPLAY_MAP) {
    return make('layout', 'display', `display.${utility}`, 'display', DISPLAY_MAP[utility], DISPLAY_MAP[utility], 'string');
  }
  if (utility in POSITION_MAP) {
    return make('layout', 'position', `position.${utility}`, 'position', POSITION_MAP[utility], POSITION_MAP[utility], 'string');
  }
  if (utility in FLEX_DIR_MAP) {
    return make('layout', 'flexDirection', `flex.${utility}`, 'flex-direction', FLEX_DIR_MAP[utility], FLEX_DIR_MAP[utility], 'string');
  }
  if (utility in FLEX_WRAP_MAP) {
    return make('layout', 'flexWrap', `flex.${utility}`, 'flex-wrap', FLEX_WRAP_MAP[utility], FLEX_WRAP_MAP[utility], 'string');
  }
  if (utility in JUSTIFY_MAP) {
    return make('layout', 'justifyContent', `align.${utility}`, 'justify-content', JUSTIFY_MAP[utility], JUSTIFY_MAP[utility], 'string');
  }
  if (utility in ITEMS_MAP) {
    return make('layout', 'alignItems', `align.${utility}`, 'align-items', ITEMS_MAP[utility], ITEMS_MAP[utility], 'string');
  }
  if (utility in TEXT_ALIGN_MAP) {
    return make('typography', 'textAlign', `textAlign.${utility.replace('text-', '')}`, 'text-align', TEXT_ALIGN_MAP[utility], TEXT_ALIGN_MAP[utility], 'string');
  }
  if (utility in TEXT_TRANSFORM_MAP) {
    return make('typography', 'textTransform', `textTransform.${utility}`, 'text-transform', TEXT_TRANSFORM_MAP[utility], TEXT_TRANSFORM_MAP[utility], 'string');
  }
  if (utility in TEXT_DECORATION_MAP) {
    return make('typography', 'textDecoration', `textDecoration.${utility}`, 'text-decoration-line', TEXT_DECORATION_MAP[utility], TEXT_DECORATION_MAP[utility], 'string');
  }
  if (utility in OVERFLOW_MAP) {
    const [cssProp, val] = OVERFLOW_MAP[utility];
    return make('layout', cssProp, `overflow.${utility}`, cssProp, val, val, 'string');
  }
  if (utility === 'italic' || utility === 'not-italic') {
    const val = utility === 'italic' ? 'italic' : 'normal';
    return make('typography', 'fontStyle', `fontStyle.${val}`, 'font-style', val, val, 'string');
  }
  if (utility === 'truncate') {
    return make('typography', 'textOverflow', 'truncate', 'text-overflow', 'ellipsis', 'ellipsis', 'string');
  }
  if (utility === 'antialiased') {
    return make('typography', 'fontSmoothing', 'antialiased', '-webkit-font-smoothing', 'antialiased', 'antialiased', 'string');
  }
  if (utility === 'container') {
    return make('layout', 'container', 'layout.container', 'width', '100%', '100%', 'dimension');
  }
  if (utility === 'sr-only') {
    return make('layout', 'accessibility', 'sr-only', 'position', 'absolute', 'screen-reader-only', 'string');
  }
  if (utility === 'flex-1' || utility === 'flex-auto' || utility === 'flex-initial' || utility === 'flex-none') {
    const flexMap: Record<string, string> = {
      'flex-1': '1 1 0%',
      'flex-auto': '1 1 auto',
      'flex-initial': '0 1 auto',
      'flex-none': 'none',
    };
    return make('layout', 'flex', `flex.${utility}`, 'flex', flexMap[utility], flexMap[utility], 'string');
  }
  if (utility === 'shrink-0' || utility === 'shrink') {
    const val = utility === 'shrink-0' ? '0' : '1';
    return make('layout', 'flexShrink', `flex.${utility}`, 'flex-shrink', val, Number(val), 'number');
  }
  if (utility === 'grow-0' || utility === 'grow') {
    const val = utility === 'grow-0' ? '0' : '1';
    return make('layout', 'flexGrow', `flex.${utility}`, 'flex-grow', val, Number(val), 'number');
  }

  // 2. Grid templates & spans
  const gridColsMatch = /^grid-cols-(\d+|none|\[.+\])$/.exec(utility);
  if (gridColsMatch) {
    const rawVal = gridColsMatch[1];
    const cssVal =
      rawVal === 'none'
        ? 'none'
        : rawVal.startsWith('[')
          ? rawVal.slice(1, -1).replace(/_/g, ' ')
          : `repeat(${rawVal}, minmax(0, 1fr))`;
    return make('layout', 'gridTemplateColumns', `grid.cols-${rawVal}`, 'grid-template-columns', cssVal, cssVal, 'string');
  }
  const colSpanMatch = /^col-span-(\d+|full)$/.exec(utility);
  if (colSpanMatch) {
    const val = colSpanMatch[1] === 'full' ? '1 / -1' : `span ${colSpanMatch[1]} / span ${colSpanMatch[1]}`;
    return make('layout', 'gridColumn', `grid.col-span-${colSpanMatch[1]}`, 'grid-column', val, val, 'string');
  }

  // 3. Typography: font-size (text-xs..text-9xl or text-[18px]), font-weight, font-family, leading, tracking
  if (utility.startsWith('text-')) {
    const rest = utility.slice(5);
    // Font size with optional line height e.g. text-sm/6
    const [sizePart, lhPart] = rest.split('/');
    if (sizePart in TAILWIND_FONT_SIZE) {
      const def = TAILWIND_FONT_SIZE[sizePart];
      const lineHeight = lhPart ? (TAILWIND_LINE_HEIGHT[lhPart] ?? lhPart) : def.lineHeight;
      return make(
        'typography',
        'fontSize',
        sizePart,
        'font-size',
        def.size,
        { size: def.size, lineHeight },
        'dimension',
      );
    }
    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1);
      if (/^\d+(\.\d+)?(px|rem|em|vw|vh|%)$/.test(inner)) {
        return make('typography', 'fontSize', `custom-${inner}`, 'font-size', inner, { size: inner }, 'dimension');
      }
    }
  }

  if (utility.startsWith('font-')) {
    const rest = utility.slice(5);
    if (rest in TAILWIND_FONT_WEIGHT) {
      const w = TAILWIND_FONT_WEIGHT[rest];
      return make('typography', 'fontWeight', rest, 'font-weight', String(w), w, 'fontWeight');
    }
    if (rest in TAILWIND_FONT_FAMILY) {
      const fam = TAILWIND_FONT_FAMILY[rest];
      return make('typography', 'fontFamily', rest, 'font-family', fam, fam, 'fontFamily');
    }
    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1).replace(/_/g, ' ');
      if (/^\d{3}$/.test(inner)) {
        return make('typography', 'fontWeight', `custom-${inner}`, 'font-weight', inner, Number(inner), 'fontWeight');
      }
      return make('typography', 'fontFamily', `custom-${inner.replace(/['"]/g, '')}`, 'font-family', inner, inner, 'fontFamily');
    }
  }

  if (utility.startsWith('leading-')) {
    const rest = utility.slice(8);
    const val =
      TAILWIND_LINE_HEIGHT[rest] ??
      (rest.startsWith('[') && rest.endsWith(']') ? rest.slice(1, -1) : null);
    if (val) {
      return make('typography', 'lineHeight', rest, 'line-height', val, val, 'dimension');
    }
  }

  if (utility.startsWith('tracking-')) {
    const rest = utility.slice(9);
    const val =
      TAILWIND_LETTER_SPACING[rest] ??
      (rest.startsWith('[') && rest.endsWith(']') ? rest.slice(1, -1) : null);
    if (val) {
      return make('typography', 'letterSpacing', rest, 'letter-spacing', val, val, 'dimension');
    }
  }

  // 4. Gradient direction
  const gradDirMatch = /^bg-gradient-to-(t|tr|r|br|b|bl|l|tl)$/.exec(utility);
  if (gradDirMatch) {
    const dirMap: Record<string, string> = {
      t: 'to top', tr: 'to top right', r: 'to right', br: 'to bottom right',
      b: 'to bottom', bl: 'to bottom left', l: 'to left', tl: 'to top left',
    };
    const val = `linear-gradient(${dirMap[gradDirMatch[1]]}, var(--tw-gradient-stops))`;
    return make('color', 'backgroundImage', `gradient.${gradDirMatch[1]}`, 'background-image', val, val, 'string');
  }

  // 5. Border radius
  if (utility === 'rounded' || utility.startsWith('rounded-')) {
    const parts = utility.split('-');
    // rounded, rounded-lg, rounded-t-lg, rounded-tl-xl, rounded-[14px]
    const sidePrefixes = new Set(['t', 'r', 'b', 'l', 'tl', 'tr', 'br', 'bl', 's', 'e', 'ss', 'se', 'ee', 'es']);
    let side = '';
    let sizeKey = 'DEFAULT';
    if (parts.length === 2) {
      if (sidePrefixes.has(parts[1])) {
        side = parts[1];
      } else {
        sizeKey = parts[1];
      }
    } else if (parts.length >= 3 && sidePrefixes.has(parts[1])) {
      side = parts[1];
      sizeKey = parts.slice(2).join('-');
    } else if (parts.length >= 2) {
      sizeKey = parts.slice(1).join('-');
    }

    const resolved =
      TAILWIND_BORDER_RADIUS[sizeKey] ??
      (sizeKey.startsWith('[') && sizeKey.endsWith(']') ? sizeKey.slice(1, -1) : null);
    if (resolved) {
      const tokenKey = side ? `${side}-${sizeKey === 'DEFAULT' ? 'base' : sizeKey}` : (sizeKey === 'DEFAULT' ? 'base' : sizeKey);
      return make('radius', 'borderRadius', tokenKey, 'border-radius', resolved, resolved, 'dimension');
    }
  }

  // 6. Box shadow (check before shadow color!)
  if (utility === 'shadow' || utility.startsWith('shadow-')) {
    const key = utility === 'shadow' ? 'DEFAULT' : utility.slice(7);
    if (key in TAILWIND_BOX_SHADOW) {
      const val = TAILWIND_BOX_SHADOW[key];
      return make('shadow', 'boxShadow', key === 'DEFAULT' ? 'base' : key, 'box-shadow', val, val, 'shadow');
    }
    if (key.startsWith('[') && key.endsWith(']') && !key.startsWith('[#')) {
      const val = key.slice(1, -1).replace(/_/g, ' ');
      return make('shadow', 'boxShadow', 'custom', 'box-shadow', val, val, 'shadow');
    }
  }

  // 7. Border widths & styles (check before border colors!)
  if (utility === 'border' || /^border-(0|2|4|8|t|r|b|l|x|y)(?:-(0|2|4|8))?$/.test(utility)) {
    const widthMatch = /-(0|2|4|8)$/.exec(utility);
    const widthPx = widthMatch ? `${widthMatch[1]}px` : '1px';
    return make('border', 'borderWidth', utility, 'border-width', widthPx, widthPx, 'dimension');
  }
  if (/^border-(solid|dashed|dotted|double|hidden|none)$/.test(utility)) {
    const style = utility.slice(7);
    return make('border', 'borderStyle', utility, 'border-style', style, style, 'string');
  }
  if (utility === 'ring' || /^ring-(0|1|2|4|8|inset)$/.test(utility)) {
    const rest = utility === 'ring' ? '3px' : utility === 'ring-inset' ? 'inset' : `${utility.slice(5)}px`;
    return make('border', 'ringWidth', utility, '--tw-ring-width', rest, rest, 'dimension');
  }

  // 8. Colors (bg-, text-, border-, ring-, fill-, stroke-, from-, via-, to-, shadow-, accent-, outline-)
  for (const [prefix, cfg] of Object.entries(COLOR_PREFIX_MAP)) {
    if (utility.startsWith(`${prefix}-`)) {
      const rest = utility.slice(prefix.length + 1);
      const color = resolveColorValue(rest);
      if (color) {
        const cleanRest = rest.replace(/[\[\]#()/]/g, '').replace(/\s+/g, '-');
        return make('color', cfg.prop, `${cfg.prefix}.${cleanRest || 'custom'}`, cfg.css, color, color, 'color');
      }
    }
  }

  // 9. Sizing: w-, h-, size-, min-w-, max-w-, min-h-, max-h-
  const sizingMatch = /^(min-w|max-w|min-h|max-h|w|h|size)-(.+)$/.exec(utility);
  if (sizingMatch) {
    const [, prefix, rawVal] = sizingMatch;
    const cssMap: Record<string, string> = {
      w: 'width',
      h: 'height',
      size: 'width / height',
      'min-w': 'min-width',
      'max-w': 'max-width',
      'min-h': 'min-height',
      'max-h': 'max-height',
    };
    let resolved: string | null = null;
    if (prefix === 'max-w' && rawVal in TAILWIND_MAX_WIDTH) {
      resolved = TAILWIND_MAX_WIDTH[rawVal];
    } else {
      resolved = resolveSpacingValue(rawVal, negative);
    }
    if (resolved) {
      return make('sizing', cssMap[prefix], `${prefix}.${rawVal}`, cssMap[prefix], resolved, resolved, 'dimension');
    }
  }

  // 10. Spacing: p-, px-, py-, m-, mx-, gap-, space-x-, inset-, top-, etc.
  const spacingKeys = Object.keys(SPACING_PREFIX_MAP).sort((a, b) => b.length - a.length);
  for (const prefix of spacingKeys) {
    if (utility.startsWith(`${prefix}-`)) {
      const rest = utility.slice(prefix.length + 1);
      const resolved = resolveSpacingValue(rest, negative);
      if (resolved) {
        const cfg = SPACING_PREFIX_MAP[prefix];
        const key = `${negative ? '-' : ''}${prefix}-${rest}`;
        return make('spacing', cfg.prop, key, cfg.css, resolved, resolved, 'dimension');
      }
    }
  }

  // 11. Z-index
  const zMatch = /^z-(\d+|auto|\[.+\])$/.exec(utility);
  if (zMatch) {
    const rawVal = zMatch[1];
    const val = rawVal.startsWith('[') ? rawVal.slice(1, -1) : rawVal;
    const num = /^\d+$/.test(val) ? (negative ? -Number(val) : Number(val)) : val;
    return make('layout', 'zIndex', `z.${negative ? '-' : ''}${val}`, 'z-index', String(num), num, 'number');
  }

  // 12. Opacity
  const opacityMatch = /^opacity-(\d+|\[.+\])$/.exec(utility);
  if (opacityMatch) {
    const rawVal = opacityMatch[1];
    const resolved = rawVal.startsWith('[') ? rawVal.slice(1, -1) : `${Number(rawVal) / 100}`;
    return make('effect', 'opacity', `opacity.${rawVal}`, 'opacity', resolved, Number(resolved) || resolved, 'number');
  }

  // 13. Blur & backdrop-blur
  const blurMatch = /^(backdrop-)?blur(?:-(\w+|\[.+\]))?$/.exec(utility);
  if (blurMatch) {
    const isBackdrop = Boolean(blurMatch[1]);
    const key = blurMatch[2] ?? 'DEFAULT';
    const val =
      TAILWIND_BLUR[key] ??
      (key.startsWith('[') && key.endsWith(']') ? key.slice(1, -1) : null);
    if (val) {
      const cssProp = isBackdrop ? 'backdrop-filter' : 'filter';
      const cssVal = `blur(${val})`;
      return make('effect', isBackdrop ? 'backdropBlur' : 'blur', `${isBackdrop ? 'backdrop-' : ''}blur.${key}`, cssProp, cssVal, cssVal, 'string');
    }
  }

  // 14. Transitions, durations, easing, animations
  if (utility === 'transition' || /^transition-(none|all|colors|opacity|shadow|transform)$/.test(utility)) {
    const prop = utility === 'transition' ? 'color, background-color, border-color, fill, stroke, opacity, box-shadow, transform' : utility.slice(11);
    return make('transition', 'transitionProperty', utility, 'transition-property', prop, prop, 'string');
  }
  const durMatch = /^duration-(\d+|\[.+\])$/.exec(utility);
  if (durMatch) {
    const rawVal = durMatch[1];
    const val = rawVal.startsWith('[') ? rawVal.slice(1, -1) : `${rawVal}ms`;
    return make('transition', 'transitionDuration', `duration.${rawVal}`, 'transition-duration', val, val, 'duration');
  }
  const easeMatch = /^ease-(linear|in|out|in-out|\[.+\])$/.exec(utility);
  if (easeMatch) {
    const key = easeMatch[1];
    const val = TAILWIND_EASING[key] ?? key.slice(1, -1);
    return make('transition', 'transitionTimingFunction', `ease.${key}`, 'transition-timing-function', val, val, 'cubicBezier');
  }
  const animMatch = /^animate-(none|spin|ping|pulse|bounce)$/.exec(utility);
  if (animMatch) {
    return make('transition', 'animation', `animate.${animMatch[1]}`, 'animation', animMatch[1], animMatch[1], 'string');
  }

  // 15. Interactivity (cursor, select, pointer-events)
  const cursorMatch = /^cursor-([a-z-]+)$/.exec(utility);
  if (cursorMatch) {
    return make('interactivity', 'cursor', `cursor.${cursorMatch[1]}`, 'cursor', cursorMatch[1], cursorMatch[1], 'string');
  }
  const selectMatch = /^select-(none|text|all|auto)$/.exec(utility);
  if (selectMatch) {
    return make('interactivity', 'userSelect', `select.${selectMatch[1]}`, 'user-select', selectMatch[1], selectMatch[1], 'string');
  }
  const pointerMatch = /^pointer-events-(none|auto)$/.exec(utility);
  if (pointerMatch) {
    return make('interactivity', 'pointerEvents', `pointer-events.${pointerMatch[1]}`, 'pointer-events', pointerMatch[1], pointerMatch[1], 'string');
  }

  // 16. Scale / Translate / Rotate transforms
  const scaleMatch = /^scale(?:-(x|y))?-(\d+)$/.exec(utility);
  if (scaleMatch) {
    const axis = scaleMatch[1] ? scaleMatch[1].toUpperCase() : '';
    const factor = Number(scaleMatch[2]) / 100;
    const cssVal = axis ? `scale${axis}(${factor})` : `scale(${factor})`;
    return make('effect', 'transform', `transform.${utility}`, 'transform', cssVal, cssVal, 'string');
  }

  // Fallback: unrecognized custom class
  return make('unrecognized', 'custom', utility, 'custom', raw, raw, 'string');
}
