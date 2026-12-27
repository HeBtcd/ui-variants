# ui-variants

[English](README.md) / [简体中文](README.zh-CN.md)

Zero-dependency Node.js variant-grammar synthesizer and state-space patch differ for `design.json`.

* [`gate.mjs`](src/synthesis/gate.mjs): override-addressability check; [`build-samples.mjs`](src/synthesis/build-samples.mjs): sample extraction
* [`compile-component.mjs`](src/synthesis/compile-component.mjs): infers variant grammars and emits `design.json` + `manifest.json` grids
* [`diff.mjs`](src/backport/diff.mjs): diffs grid edits into `candidates.stateSpacePatch` (`variantRules`, `addedVariants`, `forbidden`)

## Getting Started

Node.js 22.11+:

```sh
npm test
node src/synthesis/compile-component.mjs --comp-doc fixtures/comp-doc.sample.json --name Button/Primary --out out
node src/backport/cli.mjs --before out/synthetic-file-0001/design.json --after out/synthetic-file-0001/design.json --out out/diff.json
```

[`src/index.mjs`](src/index.mjs) · [`comp-doc.sample.json`](fixtures/comp-doc.sample.json) · [MIT](LICENSE)
