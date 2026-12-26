# ui-variants

[English](README.md) / [简体中文](README.zh-CN.md)

Turn examples of a component into an editable grid of states. After a designer edits the grid, compare it with the original to see which changes could become shared rules and which states were added or removed.

## Compile a button

Use Node.js 22.11 or later. The project has no runtime dependencies. Run these commands from the checkout in a fresh output directory.

```sh
npm test
node src/synthesis/compile-component.mjs --comp-doc fixtures/comp-doc.sample.json --name Button/Primary --out out
node src/backport/cli.mjs --before out/synthetic-file-0001/design.json --after out/synthetic-file-0001/design.json --out out/diff.json
```

The [fixture](fixtures/comp-doc.sample.json) yields four variants in two columns. The compiler writes `out/manifest.json` and a design document for each source. Comparing a document with itself should report `deltaCount: 0`. Edit a copy and point `--after` at it to inspect the resulting patch.

## Work from a design export

For a `design.json` with a component set, replace `40:1` with its node ID or exact name. The [gate](src/synthesis/gate.mjs) checks whether overrides can still address their targets. Supply `--manifest`, `--props` or `--capture` when you have the corresponding restore manifest, property data or structural capture.

```sh
node src/synthesis/gate.mjs --design design.json --target 40:1
node src/synthesis/build-samples.mjs --design design.json --target 40:1 --out samples.json
node src/synthesis/compile-component.mjs --samples samples.json --out expanded
```

[Sample extraction](src/synthesis/build-samples.mjs) may write a file and still exit with status 1 if a referenced master is missing. Resolve those dependencies before interpreting the result. For an explicit model, the [compiler](src/synthesis/compile-component.mjs) also accepts `--design` and `--grammar` together, with optional `--constraints` and `--strict-constraints`.

The [ES module API](src/index.mjs) exposes `synthesizeComponentSet`, `expandStateSpaceToPage` and `diffForBackport`. The [diff](src/backport/diff.mjs) returns raw changes alongside `candidates.stateSpacePatch`. Review its `variantRules`, `addedVariants` and `forbidden` before changing the source component. The CLI only writes a proposal.
