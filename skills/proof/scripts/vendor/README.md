# Vendored libraries

`render.mjs` loads these files directly; there is no install step and no `node_modules`.

| File | Source | Version | License |
|---|---|---|---|
| `markdown-it.min.cjs` | npm `markdown-it`, `dist/markdown-it.min.js`, unchanged (renamed to `.cjs` so Node loads it as CommonJS under any parent `package.json`) | 14.3.3 | MIT, [LICENSE-markdown-it](LICENSE-markdown-it) |
| `highlight.cjs` | npm `highlight.js`, `lib/core.js` plus `lib/languages/<name>.js` for typescript, javascript, python, go, rust, java, kotlin, ruby, php, bash, shell, sql, json, yaml, ini (toml), css, xml (html), http, diff, dockerfile, markdown, plaintext, concatenated unminified | 11.12.0 | BSD-3-Clause, [LICENSE-highlight.js](LICENSE-highlight.js) |

`markdown-it.min.cjs` bundles five more packages; their notices ship here too:

| Bundled in markdown-it | License |
|---|---|
| `entities` | BSD-2-Clause, [LICENSE-entities](LICENSE-entities) |
| `linkify-it` | MIT, [LICENSE-linkify-it](LICENSE-linkify-it) |
| `mdurl` | MIT, [LICENSE-mdurl](LICENSE-mdurl) |
| `punycode.js` | MIT, [LICENSE-punycode.js](LICENSE-punycode.js) |
| `uc.micro` | MIT, [LICENSE-uc.micro](LICENSE-uc.micro) |

## Rebuild

```sh
mkdir /tmp/vend && cd /tmp/vend
npm pack markdown-it@14.3.3 highlight.js@11.12.0
mkdir markdown-it hljs && tar xzf markdown-it-14.3.3.tgz -C markdown-it && tar xzf highlight.js-11.12.0.tgz -C hljs
bash <skill dir>/scripts/vendor/build.sh /tmp/vend/markdown-it/package /tmp/vend/hljs/package
```

`build.sh` copies markdown-it, its license and the five bundled packages' licenses (fetched with `npm pack`), the highlight.js license, and generates `highlight.cjs` by wrapping each CommonJS module in its own function scope and registering the languages above. To add a language, add its name to `LANGS` in `build.sh` and rebuild; `render.test.mjs` keeps the skill under 1 MB and `vendor/` under 500 KB.
