# ui-variants

[English](README.md) / [简体中文](README.zh-CN.md)

从组件样本推断变体规则，展开成可编辑的状态矩阵。设计师改完矩阵后，可以对照原稿查看哪些修改适合写成共用规则，哪些状态被新增或删除。

## 用按钮样本验证

使用 Node.js 22.11 或更高版本，无需安装第三方依赖。在仓库根目录运行以下命令，输出目录选用尚未使用的路径。

```sh
npm test
node src/synthesis/compile-component.mjs --comp-doc fixtures/comp-doc.sample.json --name Button/Primary --out out
node src/backport/cli.mjs --before out/synthetic-file-0001/design.json --after out/synthetic-file-0001/design.json --out out/diff.json
```

[示例数据](fixtures/comp-doc.sample.json) 会生成两列共四个变体。编译器写出 `out/manifest.json` 和各来源的设计文档。同一份文档自比时应得到 `deltaCount: 0`。另存一份并修改，再将 `--after` 指向副本，即可查看建议的变更。

## 从设计导出文件提取样本

如果 `design.json` 中含有组件集，把 `40:1` 换成节点 ID 或准确名称。[校验程序](src/synthesis/gate.mjs) 检查覆盖值能否定位到目标节点。如有还原清单、属性数据或结构快照，可分别传入 `--manifest`、`--props` 或 `--capture`。

```sh
node src/synthesis/gate.mjs --design design.json --target 40:1
node src/synthesis/build-samples.mjs --design design.json --target 40:1 --out samples.json
node src/synthesis/compile-component.mjs --samples samples.json --out expanded
```

如果缺少被引用的主组件，[样本提取程序](src/synthesis/build-samples.mjs) 可能写出文件后仍以状态码 1 退出。先补齐依赖再分析结果。已有明确规则时，[编译器](src/synthesis/compile-component.mjs) 也可同时接收 `--design` 和 `--grammar`，并可选用 `--constraints` 和 `--strict-constraints`。

[ES 模块接口](src/index.mjs) 提供 `synthesizeComponentSet`、`expandStateSpaceToPage` 和 `diffForBackport`。[差异分析](src/backport/diff.mjs) 同时返回原始变更和 `candidates.stateSpacePatch`。修改源组件前，先审核其中的 `variantRules`、`addedVariants` 和 `forbidden`。命令行只写出候选方案。
