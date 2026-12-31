import { demo } from '../skills/patchfilm/scripts/story.mjs'

// The Lit example reproduces an actual fix. See NOTICE.md for attribution.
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
}
