# ui-variants

[English](README.md) / [简体中文](README.zh-CN.md)

零依赖 Node.js 组件变体工具，从 `design.json` 推断变体规则、展开状态矩阵并生成回传补丁。

* 用 [`gate.mjs`](src/synthesis/gate.mjs) 检查覆盖可达性，[`build-samples.mjs`](src/synthesis/build-samples.mjs) 提取组件样本
* 用 [`compile-component.mjs`](src/synthesis/compile-component.mjs) 推断规则并展开可编辑的 `design.json` 与 `manifest.json`
* 用 [`diff.mjs`](src/backport/diff.mjs) 对比修改，输出 `candidates.stateSpacePatch` 补丁提案而不改原件

## 快速开始

需要 Node.js 22.11+。

```sh
npm test
node src/synthesis/compile-component.mjs --comp-doc fixtures/comp-doc.sample.json --name Button/Primary --out out
node src/backport/cli.mjs --before out/synthetic-file-0001/design.json --after out/synthetic-file-0001/design.json --out out/diff.json
```

入口见 [`src/index.mjs`](src/index.mjs)，样例见 [`comp-doc.sample.json`](fixtures/comp-doc.sample.json)。[MIT](LICENSE)。
