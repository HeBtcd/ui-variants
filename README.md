# ui-variants

Zero-dependency Node.js ESM library and CLIs for component variant sample synthesis, canonical `design.json` state-space expansion, and backport diffing.

## Requirements

- Node.js `>=22.11.0`

## Exports

- `.` (`./src/index.mjs`): re-exports `./synthesis`, `expandStateSpaceToPage`, `STATE_SPACE_SCHEMA`, `DEFAULT_PLACEMENT`, `diffForBackport`, and `BACKPORT_SCHEMA`.
- `./synthesis` (`./src/synthesis/index.mjs`): `normalizeSample`, `normalizeSamples`, `countNodes`, `alignSamples`, `walkSkeleton`, `inferOperators`, `correlateVisibility`, `triggerMatchesState`, `sampleCoversState`, `synthesizeComponentSet`, `compileComponent`, `compileSynthesizedComponent`, `compileSynthesizedSamples`, `expandStateSpaceToPage`, `writeComponentBundle`, `STATE_SPACE_SCHEMA`, `DEFAULT_PLACEMENT`.
- `./synthesis/build-samples` (`./src/synthesis/build-samples.mjs`): `selectTargetComponent`, `buildSynthesisInputs`, `buildFrameworkFromSamples`, `main`.
- `./synthesis/gate` (`./src/synthesis/gate.mjs`): `checkOverrideAddresses`, `runGate`, `main`.
- `./backport` (`./src/backport/diff.mjs`): `diffForBackport`, `BACKPORT_SCHEMA`.
- `./backport/cli` (`./src/backport/cli.mjs`): `parseCliArgs`, `main`.

## Test

```sh
npm test
```
