/**
 * The on-the-clock yellow (--color-on-clock, #FDE047) means one thing: this pick is being made now. It once doubled
 * as the dark warning colour, so take-now verdicts, injury tags and tier cliffs read as "on the clock". In CSS the
 * yellow may only be used by a rule whose selector names the clock (.is-on-clock, [data-clock],
 * [data-state=on-clock]) or the board's active team and round headers; such a rule must not take the warning
 * colour either. A custom property that names the clock may alias it (`--board-on-clock: var(--color-on-clock)`).
 * In TS/TSX, Tailwind class strings may use it only in the on-the-clock components below.
 */

const clockMessage = 'The on-the-clock yellow (--color-on-clock, #FDE047) means only "this pick is being made now". Use it in an on-the-clock selector (.is-on-clock, [data-clock], [data-state=on-clock]) or component; caution and attention use --color-warning.';
const warningMessage = 'An on-the-clock element takes --color-on-clock, not the warning colour: warning means caution, not "your pick".';

/** The yellow by token, alias or literal value. */
const CLOCK_VALUE = /var\(--[\w-]*clock[\w-]*\)|#fde047\b|\b253[\s,_]+224[\s,_]+71\b/i;
const WARNING_VALUE = /var\(--[\w-]*warning[\w-]*\)/i;
/** Selectors whose elements mean "on the clock": the board's active cell, team and round, the banner and rail tile. */
const CLOCK_SELECTOR = /clock|\.is-active-(?:team|round)\b/i;
/** Components that draw the on-the-clock state, relative to web-app/src. */
const CLOCK_COMPONENTS = ['features/draft-room/DraftBoard.tsx', 'features/draft-room/DraftTurnBanner.tsx', 'features/assistant/AssistantRail.tsx'];
const CLOCK_UTILITY = /^-?(?:bg|text|border(?:-[xytrblse])?|fill|stroke|ring(?:-offset)?|outline|(?:inset-)?shadow|from|via|to|decoration|accent|caret|divide|placeholder)-on-clock(?:\/\S+)?$/;

/** The utility without variants such as `hover:` or an important `!`; brackets keep their colons. */
function utility(token) {
  let depth = 0;
  let start = 0;
  for (let index = 0; index < token.length; index += 1) {
    if (token[index] === '[' || token[index] === '(') depth += 1;
    else if (token[index] === ']' || token[index] === ')') depth -= 1;
    else if (token[index] === ':' && depth === 0) start = index + 1;
  }
  return token.slice(start).replace(/^!|!$/g, '');
}

function usesClock(classes) {
  return /--color-on-clock|#fde047|253[\s,_]+224[\s,_]+71/i.test(classes) || classes.split(/\s+/).some((token) => CLOCK_UTILITY.test(utility(token)));
}

function classStringRule(context) {
  const file = context.filename.replaceAll('\\', '/');
  if (CLOCK_COMPONENTS.some((component) => file.endsWith(`/web-app/src/${component}`))) return {};
  const visit = (node, text) => {
    if (typeof text === 'string' && usesClock(text)) context.report({ node, messageId: 'clock' });
  };
  return {
    Literal: (node) => visit(node, node.value),
    TemplateElement: (node) => visit(node, node.value.cooked),
  };
}

// Comments become spaces, so offsets still map to the source.
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => ' '.repeat(comment.length));
}

function cssRule(context) {
  return {
    Program() {
      const source = stripComments(context.sourceCode.text);
      // Innermost blocks: a selector (after any earlier statement) and declarations without nested braces.
      for (const block of source.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
        const selector = block[1].slice(block[1].lastIndexOf(';') + 1);
        const onClock = CLOCK_SELECTOR.test(selector);
        const bodyStart = block.index + block[1].length + 1;
        for (const declaration of block[2].matchAll(/([-\w]+)\s*:\s*([^;]+)/g)) {
          const [, property, value] = declaration;
          const messageId = onClock
            ? WARNING_VALUE.test(value) && 'warning'
            : CLOCK_VALUE.test(value) && !(property.startsWith('--') && /clock/i.test(property)) && 'clock';
          if (!messageId) continue;
          const start = context.sourceCode.getLocFromIndex(bodyStart + declaration.index);
          context.report({ loc: { start, end: { line: start.line, column: start.column + property.length } }, messageId });
        }
      }
    },
  };
}

export const clockColorRules = {
  'clock-color-scope': {
    meta: {
      type: 'problem', schema: [], messages: { clock: clockMessage, warning: warningMessage },
      docs: {
        description: 'Keeps the on-the-clock yellow on on-the-clock selectors and components, and the warning colour off them.',
        hint: 'Use --color-warning for caution; keep --color-on-clock in .is-on-clock, [data-clock] or [data-state=on-clock] rules.',
      },
    },
    create: (context) => (context.filename.endsWith('.css') ? cssRule : classStringRule)(context),
  },
};
