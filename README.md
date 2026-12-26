# ui-variants

[English](README.md) / [简体中文](README.zh-CN.md)

Zero-dependency Node.js synthesizer that turns `design.json` samples into editable state matrices and diffs edits into backport patches.

* Checks override addressability in [`gate.mjs`](src/synthesis/gate.mjs) and extracts samples via [`build-samples.mjs`](src/synthesis/build-samples.mjs)
* Infers variant grammars and expands editable `design.json` + `manifest.json` grids in [`compile-component.mjs`](src/synthesis/compile-component.mjs)
* Diffs edited grids in [`diff.mjs`](src/backport/diff.mjs), emitting `candidates.stateSpacePatch` (`variantRules`, `addedVariants`, `forbidden`) without touching sources

## Getting Started

Requires Node.js 22.11+.

```sh
npm test
node src/synthesis/compile-component.mjs --comp-doc fixtures/comp-doc.sample.json --name Button/Primary --out out
node src/backport/cli.mjs --before out/synthetic-file-0001/design.json --after out/synthetic-file-0001/design.json --out out/diff.json
```

API: [`src/index.mjs`](src/index.mjs). Fixture: [`comp-doc.sample.json`](fixtures/comp-doc.sample.json). [MIT](LICENSE).
