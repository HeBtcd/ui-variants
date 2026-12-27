# ui-variants

[English](README.md) / [简体中文](README.zh-CN.md)

零依赖 Node.js `design.json` 变体文法综合器与状态空间补丁差分器。

* [`gate.mjs`](src/synthesis/gate.mjs)：覆盖可达性校验；[`build-samples.mjs`](src/synthesis/build-samples.mjs)：组件样本提取
* [`compile-component.mjs`](src/synthesis/compile-component.mjs)：推断变体文法并展开 `design.json` 与 `manifest.json` 状态矩阵
* [`diff.mjs`](src/backport/diff.mjs)：对比矩阵编辑并输出 `candidates.stateSpacePatch`（`variantRules`、`addedVariants`、`forbidden`）

## 快速开始

Node.js 22.11+：

```sh
npm test
node src/synthesis/compile-component.mjs --comp-doc fixtures/comp-doc.sample.json --name Button/Primary --out out
node src/backport/cli.mjs --before out/synthetic-file-0001/design.json --after out/synthetic-file-0001/design.json --out out/diff.json
```

[`src/index.mjs`](src/index.mjs) · [`comp-doc.sample.json`](fixtures/comp-doc.sample.json) · [MIT](LICENSE)
