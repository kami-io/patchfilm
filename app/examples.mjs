import { demo } from '../skills/patchfilm/scripts/story.mjs'

// Lit and BudouX show merged changes. See NOTICE.md for attribution.
export const examples = {
  zero: demo,
  lit: {
    "version": 1,
    "title": "One button, two false positives",
    "patch": "--- a/src/rules/binding-positions.ts\n+++ b/src/rules/binding-positions.ts\n@@ -72,2 +73,5 @@ export const rule: Rule.RuleModule = {\n             if (tagPattern.test(prev.value.raw)) {\n+              if (getStaticTagName(node, i, context.sourceCode)) {\n+                continue;\n+              }\n               context.report({",
    "command": "lit/binding-positions",
    "before": "2 errors",
    "after": "0 errors",
    "repro": "import {html, literal} from 'lit/static-html.js';\nconst tag = literal`button`;\nhtml`<${tag}>Save</${tag}>`;",
    "reproFile": "button.js",
    "duration": 10,
    "theme": "lagoon"
  },
  dates: {
    "version": 1,
    "title": "Keep the last day of the month",
    "patch": "--- a/dates.py\n+++ b/dates.py\n@@ -8,3 +8,3 @@\n def days_in_month(year, month):\n     _, last = calendar.monthrange(year, month)\n-    return range(1, last)\n+    return range(1, last + 1)",
    "command": "len(days_in_month(2024, 2))",
    "before": "28",
    "after": "29",
    "theme": "paper",
    "duration": 8
  },
  // Compare output tokens, with one tag or text run per line. See examples/budoux.
  budoux: {
    "version": 1,
    "title": "Keep Japanese phrases together",
    "patch": "--- a/output.tokens.html\n+++ b/output.tokens.html\n@@ -1,6 +1,7 @@\n <p style=\"word-break: keep-all; overflow-wrap: anywhere;\">\n 今日は&#8203;天気です。\n+</p>\n <span style=\"word-break: keep-all; overflow-wrap: anywhere;\">\n <hr>\n 明日は&#8203;雨です。\n </span>",
    "command": "getComputedStyle(el).wordBreak",
    "before": "normal",
    "after": "keep-all",
    "theme": "paper",
    "duration": 10,
    "repro": "<p>今日は天気です。<hr>明日は雨です。",
    "reproFile": "input.html"
  },
}

// Keep source links separate from editable and imported projects.
export const exampleInfo = {
  zero: { caption: 'JavaScript · A two-character fix' },
  lit: {
    caption: 'ESLint · Lit #293',
    label: 'Lit #293',
    url: 'https://github.com/43081j/eslint-plugin-lit/pull/293',
  },
  dates: { caption: 'Python · A leap year bug' },
  budoux: {
    caption: 'Rendered HTML · Google BudouX #1640',
    label: 'BudouX #1640',
    url: 'https://github.com/google/budoux/pull/1640',
  },
}
