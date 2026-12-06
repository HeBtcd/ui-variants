export { normalizeSample, normalizeSamples, countNodes } from './normalize.mjs';
export { alignSamples, walkSkeleton } from './align.mjs';
export { inferOperators, correlateVisibility, triggerMatchesState, sampleCoversState } from './operators.mjs';
export { synthesizeComponentSet } from './synthesize.mjs';
export {
  compileComponent,
  compileSynthesizedComponent,
  compileSynthesizedSamples,
  expandStateSpaceToPage,
  writeComponentBundle,
  STATE_SPACE_SCHEMA,
  DEFAULT_PLACEMENT,
} from './compile-component.mjs';
