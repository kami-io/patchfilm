### Patch excerpt

- **Title** `Keep Japanese phrases together`
- **File** `output.tokens.html`
- **Scope** New lines 1–7 · 0 removed, 1 added

```diff
 <p style="word-break: keep-all; overflow-wrap: anywhere;">
 今日は&#8203;天気です。
+</p>
 <span style="word-break: keep-all; overflow-wrap: anywhere;">
 <hr>
 明日は&#8203;雨です。
 </span>
```

### Verification

- **Check** `getComputedStyle(el).wordBreak`
- **Before** `normal`
- **After** `keep-all`

### Example

- **Name** `input.html`

```
<p>今日は天気です。<hr>明日は雨です。
```
