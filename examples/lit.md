### Patch excerpt

- **Title** `One button, two false positives`
- **File** `src/rules/binding-positions.ts`
- **Scope** New lines 73–77 · 0 removed, 3 added

```diff
 if (tagPattern.test(prev.value.raw)) {
+  if (getStaticTagName(node, i, context.sourceCode)) {
+    continue;
+  }
   context.report({
```

### Verification

- **Check** `lit/binding-positions`
- **Before** `2 errors`
- **After** `0 errors`

### Example

- **Name** `button.js`

```
import {html, literal} from 'lit/static-html.js';
const tag = literal`button`;
html`<${tag}>Save</${tag}>`;
```
