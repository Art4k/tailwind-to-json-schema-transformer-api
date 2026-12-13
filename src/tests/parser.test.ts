import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  deterministicHash,
  extractHtmlElements,
  resolveTailwindClass,
  transformTailwindToJson,
} from '../parser/index.js';

describe('Tailwind-to-JSON Parser Engine', () => {
  it('parses nested HTML and JSX className attributes accurately', () => {
    const jsx = `
      <section id="hero" className="py-12 px-6 bg-slate-950">
        <h1 className={'text-4xl font-bold text-white'}>Hello</h1>
        <img class="w-1/2 rounded-2xl shadow-xl" src="/preview.png" />
      </section>
    `;
    const ast = extractHtmlElements(jsx);
    assert.equal(ast.length, 1);
    assert.equal(ast[0].tag, 'section');
    assert.equal(ast[0].id, 'hero');
    assert.deepEqual(ast[0].classes, ['py-12', 'px-6', 'bg-slate-950']);
    assert.equal(ast[0].children.length, 2);
    assert.equal(ast[0].children[0].textPreview, 'Hello');
    assert.equal(ast[0].children[1].tag, 'img');
  });

  it('handles raw space-separated Tailwind utility strings without HTML tags', () => {
    const result = transformTailwindToJson('flex items-center gap-4 p-6 bg-indigo-600 text-white rounded-xl');
    assert.equal(result.stats.elementCount, 1);
    assert.equal(result.stats.coveragePercent, 100);
    assert.equal(result.tokens?.colors['bg.indigo-600'], '#4f46e5');
    assert.equal(result.tokens?.colors['text.white'], '#ffffff');
    assert.equal(result.tokens?.radii.xl, '0.75rem');
  });

  it('resolves opacity modifiers, arbitrary values, negative spacing, and variants', () => {
    const bgAlpha = resolveTailwindClass('hover:bg-indigo-500/80');
    assert.equal(bgAlpha.category, 'color');
    assert.deepEqual(bgAlpha.states, ['hover']);
    assert.equal(bgAlpha.resolvedValue, 'rgb(99 102 241 / 0.8)');

    const customHex = resolveTailwindClass('bg-[#1da1f2]');
    assert.equal(customHex.category, 'color');
    assert.equal(customHex.resolvedValue, '#1da1f2');

    const negMargin = resolveTailwindClass('md:-mt-4');
    assert.equal(negMargin.category, 'spacing');
    assert.equal(negMargin.responsive, 'md');
    assert.equal(negMargin.negative, true);
    assert.equal(negMargin.resolvedValue, '-1rem');

    const fracWidth = resolveTailwindClass('w-1/2');
    assert.equal(fracWidth.category, 'sizing');
    assert.equal(fracWidth.resolvedValue, '50%');

    const customFont = resolveTailwindClass('text-[18px]');
    assert.equal(customFont.category, 'typography');
    assert.deepEqual(customFont.resolvedValue, { size: '18px' });
  });

  it('generates W3C DTCG tokens, JSON Schema 2020-12, and CSS custom properties', () => {
    const html = `
      <button class="px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm shadow-lg transition duration-200 ease-out md:px-8">
        Deploy Now
      </button>
    `;
    const res = transformTailwindToJson(html, {
      format: 'full',
      schemaTitle: 'ButtonTokens',
    });

    assert.equal(res.stats.unrecognizedClasses, 0);
    assert.equal(res.stats.coveragePercent, 100);
    assert.ok(res.tokens);
    assert.ok(res.dtcg);
    assert.ok(res.jsonSchema);
    assert.ok(res.cssVariables?.includes('--ds-color-bg-emerald-500: #10b981;'));
    assert.equal(res.jsonSchema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(res.jsonSchema.title, 'ButtonTokens');

    const dtcgColor = res.dtcg.color as Record<string, { $value: string; $type: string }>;
    assert.equal(dtcgColor['bg.emerald-500'].$value, '#10b981');
    assert.equal(dtcgColor['bg.emerald-500'].$type, 'color');

    assert.deepEqual(res.tokens.responsiveBreakpoints, ['md']);
    assert.deepEqual(res.tokens.stateVariants, ['hover']);
  });

  it('supports format filtering (dtcg / schema / tokens) and deterministic hashing', () => {
    const html = '<div class="p-4 bg-blue-600 text-white rounded-md">Hi</div>';
    const dtcgOnly = transformTailwindToJson(html, { format: 'dtcg', includeAst: false, includeCssVariables: false });
    assert.ok(dtcgOnly.dtcg);
    assert.equal(dtcgOnly.tokens, undefined);
    assert.equal(dtcgOnly.jsonSchema, undefined);
    assert.equal(dtcgOnly.ast, undefined);

    const h1 = deterministicHash(html);
    const h2 = deterministicHash(html);
    assert.equal(h1, h2);
    assert.equal(h1.length, 16);
  });

  it('tracks unrecognized custom CSS classes without crashing', () => {
    const res = transformTailwindToJson('<div class="p-4 my-custom-class another-widget">Test</div>');
    assert.equal(res.stats.resolvedClasses, 1);
    assert.equal(res.stats.unrecognizedClasses, 2);
    assert.deepEqual(res.unrecognized, ['my-custom-class', 'another-widget']);
  });
});
