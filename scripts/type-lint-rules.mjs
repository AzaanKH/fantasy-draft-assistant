/**
 * Type sizes follow the reader's font size: font sizes and line heights are rem, ratios or the design tokens
 * (var(--text-*), var(--text-display-*)), never px. A px size stays put when the browser font size is raised, so
 * body text outgrows the headings around it and fixed line boxes clip. The rule reads declarations in CSS (through
 * cssParser) and Tailwind arbitrary sizes such as `text-[13px]` or `leading-[18px]` in TS/TSX class strings.
 */

const message = 'Size type in rem, not px, so it follows the reader\'s font size: use a --text-* token (fluid display sizes are --text-display-*), rem at the 16px root (13px is 0.8125rem), or a unitless line height.';

const PX = /(?<![\w.-])\d*\.?\d+px\b/i;
const TYPE_PROPERTY = /(?<![-\w])(font-size|line-height|font|--text-[\w-]+|--leading-[\w-]+)\s*:\s*([^;}]+)/gi;
const TYPE_UTILITY = /^(?:[\w-]+:)*!?(text|leading)-\[(?:length:)?[^\]]*\]/;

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

function classStringRule(context) {
  const visit = (node, text) => {
    if (typeof text !== 'string' || !/(text|leading)-\[/.test(text)) return;
    if (text.split(/\s+/).some((token) => TYPE_UTILITY.test(token) && PX.test(token))) context.report({ node, messageId: 'px' });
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
