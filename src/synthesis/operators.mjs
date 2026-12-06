import { isPlainObject, nodeAtPath } from '../shared.mjs';
import { walkSkeleton } from './align.mjs';

export function triggerMatchesState(trigger, state) {
  if (!isPlainObject(trigger)) return false;
  for (const axis of Object.keys(trigger)) {
    if (state[axis] !== trigger[axis]) return false;
  }
  return true;
}

export function sampleCoversState(sample, state) {
  const labels = Object.keys(sample.state || {});
  for (const axis of labels) {
    if (state[axis] !== sample.state[axis]) return -1;
  }
  return labels.length;
}

function collectObservations(skel, samplesById) {
  const observations = [];
  for (const sampleId of Object.keys(skel.presence)) {
    const presence = skel.presence[sampleId];
    const sample = samplesById.get(sampleId);
    if (!sample) continue;
    const node = nodeAtPath(sample.tree, presence.path);
    if (!node) continue;
    observations.push({
      sampleId,
      state: sample.state,
      confidence: presence.confidence,
      visible: node.visible,
      characters: typeof node.characters === 'string' ? node.characters : undefined,
      componentKey: typeof node.componentKey === 'string' ? node.componentKey : undefined,
      bindings: isPlainObject(node.bindings) ? node.bindings : undefined,
      node,
    });
  }
  return observations;
}

function distinct(values) {
  return [...new Set(values)];
}

export function correlateVisibility(observations, axes) {
  if (observations.length < 2) return null;
  const visibles = distinct(observations.map((o) => o.visible));
  if (visibles.length < 2) return null;
  for (const axis of axes) {
    const groups = new Map();
    let consistent = true;
    let allLabeled = true;
    for (const obs of observations) {
      const value = obs.state ? obs.state[axis] : undefined;
      if (value === undefined) { allLabeled = false; consistent = false; break; }
      if (!groups.has(value)) groups.set(value, new Set());
      groups.get(value).add(obs.visible);
    }
    if (!consistent || !allLabeled) continue;
    if ([...groups.values()].every((set) => set.size === 1) && groups.size >= 2) {
      const mapping = {};
      for (const [value, set] of groups) mapping[value] = [...set][0];
      if (distinct(Object.values(mapping)).length >= 2) return { axis, mapping };
    }
  }
  return null;
}

function existingBindingProp(observations, attribute) {
  for (const obs of observations) {
    if (obs.bindings && typeof obs.bindings[attribute] === 'string') return obs.bindings[attribute];
  }
  return null;
}

export function inferOperators(alignment, samples, grammarEntry) {
  const operators = [];
  const assumptions = [];
  const faults = [];
  const samplesById = new Map(samples.map((s) => [s.sampleId, s]));
  const axes = grammarEntry && Array.isArray(grammarEntry.stateAxes)
    ? grammarEntry.stateAxes.map((a) => a.name).filter((n) => typeof n === 'string')
    : [];
  const transforms = grammarEntry && Array.isArray(grammarEntry.transforms) ? grammarEntry.transforms : [];

  const counters = { text: 0, bool: 0, instance: 0 };

  walkSkeleton(alignment.skeleton, (skel) => {
    const observations = collectObservations(skel, samplesById);
    if (observations.length === 0) return;
    const node = skel.node;
    const presentSamples = new Set(Object.keys(skel.presence));
    const absentSamples = samples.filter((s) => !presentSamples.has(s.sampleId));
    const highConfidence = observations.some((o) => o.confidence === 'id' || o.confidence === 'binding');

    const coveringTransforms = transforms.filter((t) => t.target === node.name || (node.id !== null && t.target === node.id));

    const visibles = distinct(observations.map((o) => o.visible));
    const presenceVaries = absentSamples.length > 0;
    const visibilityVaries = visibles.length > 1;

    if (presenceVaries || visibilityVaries) {
      const correlation = correlateVisibility(observations, axes);
      if (correlation) {
        operators.push({
          op: coveringTransforms.length > 0 || presenceVaries ? 'overlay-layer' : 'show-hide',
          skeletonPath: skel.path,
          axis: correlation.axis,
          mapping: correlation.mapping,
          presenceVaries,
          transforms: coveringTransforms.map((t) => t.id),
          evidence: observations.map((o) => ({ sampleId: o.sampleId, visible: o.visible, confidence: o.confidence })),
        });
      } else if (visibilityVaries && !presenceVaries && highConfidence) {
        counters.bool += 1;
        const prop = existingBindingProp(observations, 'visible') || `boolProp${counters.bool}`;
        operators.push({
          op: 'lift-property',
          skeletonPath: skel.path,
          property: 'visible',
          prop,
          evidence: observations.map((o) => ({ sampleId: o.sampleId, visible: o.visible, confidence: o.confidence })),
        });
        assumptions.push({
          kind: 'unexplained-visibility',
          skeletonPath: skel.path,
          detail: 'visibility differs across samples but no state axis explains it; lifted to boolean prop candidate',
        });
      } else {
        operators.push({
          op: 'overlay-layer',
          skeletonPath: skel.path,
          axis: null,
          mapping: null,
          presenceVaries,
          transforms: coveringTransforms.map((t) => t.id),
          evidence: observations.map((o) => ({ sampleId: o.sampleId, visible: o.visible, confidence: o.confidence })),
        });
        assumptions.push({
          kind: 'unexplained-overlay',
          skeletonPath: skel.path,
          detail: 'node presence/visibility varies without axis correlation; visibility resolved per-state from direct evidence and transforms only',
        });
      }
    }

    if (node.type === 'TEXT' && highConfidence) {
      const chars = observations.filter((o) => o.characters !== undefined).map((o) => o.characters);
      if (distinct(chars).length > 1) {
        counters.text += 1;
        const prop = existingBindingProp(observations, 'characters') || `textProp${counters.text}`;
        operators.push({
          op: 'replace-text',
          skeletonPath: skel.path,
          prop,
          values: observations.filter((o) => o.characters !== undefined)
            .map((o) => ({ sampleId: o.sampleId, characters: o.characters, confidence: o.confidence })),
        });
      }
    }

    if (node.type === 'INSTANCE' && highConfidence) {
      const keys = observations.filter((o) => o.componentKey !== undefined).map((o) => o.componentKey);
      if (distinct(keys).length > 1) {
        counters.instance += 1;
        const prop = existingBindingProp(observations, 'component') || `instanceProp${counters.instance}`;
        operators.push({
          op: 'swap-instance',
          skeletonPath: skel.path,
          prop,
          values: observations.filter((o) => o.componentKey !== undefined)
            .map((o) => ({ sampleId: o.sampleId, componentKey: o.componentKey, confidence: o.confidence })),
        });
      }
    }

    if (!highConfidence && observations.length > 1) {
      const chars = observations.filter((o) => o.characters !== undefined).map((o) => o.characters);
      const keys = observations.filter((o) => o.componentKey !== undefined).map((o) => o.componentKey);
      if (distinct(chars).length > 1 || distinct(keys).length > 1) {
        assumptions.push({
          kind: 'low-confidence-not-lifted',
          skeletonPath: skel.path,
          detail: 'content differs across positionally-matched samples; not lifted to a binding because match confidence is low',
        });
      }
    }
  });

  return { operators, assumptions, faults };
}
