/**
 * Type sizes follow the reader's font size: font sizes and line heights are rem, ratios or the design tokens
 * (var(--text-*), var(--text-display-*)), never px. A px size stays put when the browser font size is raised, so
 * body text outgrows the headings around it and fixed line boxes clip. The rule reads declarations in CSS (through
 * cssParser) and Tailwind arbitrary sizes such as `text-[13px]`, `leading-[18px]` or the line-height modifier
 * `text-sm/[18px]` in TS/TSX class strings, with any line-height modifier after a px size (`text-[13px]/6`), behind any variants (`data-[state=open]:`, `[&>span]:`, `min-[400px]:`).
 */

const message = 'Size type in rem, not px, so it follows the reader\'s font size: use a --text-* token (fluid display sizes are --text-display-*), rem at the 16px root (13px is 0.8125rem), or a unitless line height.';

const PX = /(?<![\w.-])\d*\.?\d+px\b/i;
const TYPE_PROPERTY = /(?<![-\w])(font-size|line-height|font|--text-[\w-]+|--leading-[\w-]+)\s*:\s*([^;}]+)/gi;
// A type utility once its variants and important marks are gone: an arbitrary text-[..] or leading-[..] size, and
// text-*'s optional line-height modifier in any form (/[18px], /6, /tight, /(--leading)). Group 1 and 2 are the
// arbitrary values; a scale or variable modifier has no px of its own, but must not hide a px size before it.
const TYPE_UTILITY = /^(?:text|leading)-(?:\[([^\]]*)\]|[\w.-]+)(?:\/(?:\[([^\]]*)\]|\([^)]*\)|[\w.-]+))?$/;

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => ' '.repeat(comment.length));
}

function cssRule(context) {
  return {
    Program() {
      const source = stripComments(context.sourceCode.text);
      for (const match of source.matchAll(TYPE_PROPERTY)) {
        if (!PX.test(match[2])) continue;
        const start = context.sourceCode.getLocFromIndex(match.index);
        context.report({ loc: { start, end: { line: start.line, column: start.column + match[1].length } }, messageId: 'px' });
      }
    },
  };
}

/** The utility after its variants: everything past the last colon outside [..] and (..), so `min-[400px]:` and
 * `[&>span]:` are variants, not part of the size. */
function utility(token) {
  let depth = 0;
  let start = 0;
  for (let index = 0; index < token.length; index += 1) {
    const char = token[index];
    if (char === '[' || char === '(') depth += 1;
    else if ((char === ']' || char === ')') && depth > 0) depth -= 1;
    else if (char === ':' && depth === 0) start = index + 1;
  }
  return token.slice(start).replace(/^!|!$/g, '');
}

/** Whether a class token sets a px font size or line height. Tailwind writes spaces in arbitrary values as `_`
 * (`text-[calc(1rem_+_2px)]`), so they are read as spaces before looking for px. */
function pxTypeClass(token) {
  const match = TYPE_UTILITY.exec(utility(token));
  return match !== null && match.slice(1).some((value) => value !== undefined && PX.test(value.replace(/_/g, ' ')));
}

function classStringRule(context) {
  const visit = (node, text) => {
    if (typeof text !== 'string' || !/(?:text|leading)-\S*\[/.test(text)) return;
    if (text.split(/\s+/).some(pxTypeClass)) context.report({ node, messageId: 'px' });
  };
  return {
    Literal: (node) => visit(node, node.value),
    TemplateElement: (node) => visit(node, node.value.cooked),
  };
}

export const typeRules = {
  'no-px-type': {
    meta: {
      type: 'problem', schema: [], messages: { px: message },
      docs: {
        description: 'Rejects px font sizes and line heights in UI stylesheets and Tailwind class strings.',
        hint: 'Use a --text-* token, rem at the 16px root, or a unitless line height.',
      },
    },
    create: (context) => (context.filename.endsWith('.css') ? cssRule : classStringRule)(context),
  },
};
