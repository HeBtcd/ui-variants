import { canon, cloneJson, hashValue, isPlainObject, nodeAtPath, validateCompDoc } from '../shared.mjs';
import { normalizeSamples } from './normalize.mjs';
import { alignSamples } from './align.mjs';
import { inferOperators, sampleCoversState, triggerMatchesState } from './operators.mjs';

const OBSERVED_VISUAL_FIELDS = [
  'transform', 'size', 'opacity', 'visible',
  'fillPaints', 'fills', 'strokePaints', 'strokes', 'strokeWeight', 'strokeAlign',
  'cornerRadius', 'fontName', 'fontSize', 'constraints', 'layoutPositioning',
  'stackMode', 'stackSpacing', 'itemSpacing', 'stackPrimaryAlignItems', 'stackCounterAlignItems',
  'stackPrimarySizing', 'stackCounterSizing', 'stackHorizontalPadding', 'stackVerticalPadding',
  'stackPaddingRight', 'stackPaddingBottom', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom',
];

function cartesian(axes) {
  let combos = [{}];
  for (const axis of axes) {
    const values = Array.isArray(axis.values) ? axis.values : [];
    const next = [];
    for (const combo of combos) {
      for (const value of values) next.push({ ...combo, [axis.name]: value });
    }
    combos = next;
  }
  return combos;
}

function enumerateStates(grammarEntry, samples, assumptions, faults) {
  if (!grammarEntry) {
    const seen = new Map();
    for (const sample of samples) {
      const key = canon(sample.state || {});
      if (!seen.has(key)) seen.set(key, { values: { ...(sample.state || {}) }, id: null });
    }
    assumptions.push({
      kind: 'no-grammar',
      detail: 'no componentGrammar entry supplied; state space limited to sample-observed states',
    });
    return { states: [...seen.values()], axes: [], axisOrder: [] };
  }

  const axes = (grammarEntry.stateAxes || []).filter((a) => isPlainObject(a) && typeof a.name === 'string');
  const axisOrder = axes.map((a) => a.name);
  const forbidden = Array.isArray(grammarEntry.forbiddenStates) ? grammarEntry.forbiddenStates : [];
  const isForbidden = (state) => forbidden.some((f) => isPlainObject(f.values) && triggerMatchesState(f.values, state));

  let states;
  const legal = Array.isArray(grammarEntry.legalStates) ? grammarEntry.legalStates : [];
  if (legal.length > 0) {
    states = legal.map((entry) => {
      const values = { ...(entry.values || {}) };
      for (const axis of axes) {
        if (values[axis.name] === undefined) {
          values[axis.name] = (axis.values || [])[0];
          assumptions.push({
            kind: 'partial-legal-state',
            detail: `legal state '${entry.id ?? '?'}' lacks axis '${axis.name}'; filled with first declared value`,
          });
        }
      }
      return { values, id: typeof entry.id === 'string' ? entry.id : null };
    });
  } else {
    states = cartesian(axes).map((values) => ({ values, id: null }));
  }

  const kept = states.filter((state) => !isForbidden(state.values));

  const MAX_STATES = 512;
  if (kept.length > MAX_STATES) {
    faults.push({
      kind: 'state-space-explosion',
      detail: `state space has ${kept.length} legal states; truncated to ${MAX_STATES}`,
    });
    return { states: kept.slice(0, MAX_STATES), axes, axisOrder };
  }
  return { states: kept, axes, axisOrder };
}

function bestCoveringSample(samples, state) {
  let best = null;
  let bestSpecificity = -1;
  for (const sample of samples) {
    const specificity = sampleCoversState(sample, state);
    if (specificity > bestSpecificity) {
      best = sample;
      bestSpecificity = specificity;
    }
  }
  return bestSpecificity >= 0 ? best : null;
}

function inferObservedVisualFields(skel, samples, samplesById, state) {
  const observations = [];
  for (const [sampleId, presence] of Object.entries(skel.presence || {})) {
    const sample = samplesById.get(sampleId);
    if (!sample) continue;
    const node = nodeAtPath(sample.tree, presence.path);
    if (node) observations.push({ sample, node });
  }
  const inferred = {};
  for (const field of OBSERVED_VISUAL_FIELDS) {
    if (field === 'visible') continue;
    const candidateValues = new Map();
    for (const axis of Object.keys(state || {})) {
      const groups = new Map();
      for (const observation of observations) {
        const axisValue = observation.sample.state?.[axis];
        if (axisValue === undefined) continue;
        if (!groups.has(axisValue)) groups.set(axisValue, []);
        groups.get(axisValue).push(observation.node[field]);
      }
      if (!groups.has(state[axis])) continue;
      let axisIsConsistent = true;
      for (const values of groups.values()) {
        const defined = values.filter((value) => value !== undefined).map((value) => canon(value));
        if (defined.length === 0 || new Set(defined).size !== 1 || defined.length !== values.length) {
          axisIsConsistent = false;
          break;
        }
      }
      if (!axisIsConsistent) continue;
      const targetValues = groups.get(state[axis]).map((value) => canon(value));
      if (targetValues.length > 0 && new Set(targetValues).size === 1) {
        candidateValues.set(targetValues[0], groups.get(state[axis])[0]);
      }
    }
    if (candidateValues.size === 1) inferred[field] = cloneJson([...candidateValues.values()][0]);
  }
  return inferred;
}

function coveringPresenceObservation(skel, samples, samplesById, state) {
  let best = null;
  let bestSpecificity = -1;
  for (const sampleId of Object.keys(skel.presence)) {
    const sample = samplesById.get(sampleId);
    if (!sample) continue;
    const specificity = sampleCoversState(sample, state);
    if (specificity > bestSpecificity) {
      best = sample;
      bestSpecificity = specificity;
    }
  }
  return bestSpecificity >= 0 ? best : null;
}

function resolveVisible(skel, visibilityOp, state, samples, samplesById, transforms, resolutionNotes) {
  const coveringAny = bestCoveringSample(samples, state);
  if (coveringAny) {
    if (skel.presence[coveringAny.sampleId]) {
      const obsNode = nodeAtPath(coveringAny.tree, skel.presence[coveringAny.sampleId].path);
      if (obsNode) {
        for (const transform of transforms) {
          if ((transform.target === skel.node.name || (skel.node.id !== null && transform.target === skel.node.id))
            && triggerMatchesState(transform.trigger, state)
            && (transform.operation === 'show') !== obsNode.visible) {
            resolutionNotes.push({
              skeletonPath: skel.path,
              kind: 'transform-evidence-conflict',
              transformId: transform.id,
              evidence: obsNode.visible,
              transformSays: transform.operation === 'show',
            });
          }
        }
        return { visible: obsNode.visible, source: 'evidence' };
      }
    } else {
      return { visible: false, source: 'absence-evidence' };
    }
  }
  for (const transform of transforms) {
    if ((transform.target === skel.node.name || (skel.node.id !== null && transform.target === skel.node.id))
      && triggerMatchesState(transform.trigger, state)) {
      return { visible: transform.operation === 'show', source: `transform:${transform.id}` };
    }
  }
  if (visibilityOp && visibilityOp.mapping && visibilityOp.axis && state[visibilityOp.axis] !== undefined
    && visibilityOp.mapping[state[visibilityOp.axis]] !== undefined) {
    resolutionNotes.push({ skeletonPath: skel.path, kind: 'generalized-by-axis-mapping', axis: visibilityOp.axis });
    return { visible: visibilityOp.mapping[state[visibilityOp.axis]], source: 'axis-mapping' };
  }
  resolutionNotes.push({ skeletonPath: skel.path, kind: 'defaulted-visibility' });
  const presentEverywhere = Object.keys(skel.presence).length >= samples.length;
  return { visible: presentEverywhere ? skel.node.visible !== false : false, source: 'default' };
}

function emitTree(skeleton, ctx, variantIndex) {
  const out = [];
  for (const skel of skeleton) {
    out.push(emitNode(skel, ctx, variantIndex));
  }
  return out;
}

function pickOp(ops, kinds) {
  return ops.find((op) => kinds.includes(op.op)) || null;
}

function emitNode(skel, ctx, variantIndex) {
  const { samples, samplesById, operatorsByPath, state, transforms, resolutionNotes, referenceSampleId } = ctx;
  const source = skel.node;
  const node = {};
  for (const key of Object.keys(source)) {
    if (['children', 'visible', 'characters', 'componentKey', 'id', 'bindings'].includes(key)) continue;
    node[key] = source[key];
  }

  node.id = `synth:v${variantIndex}${skel.path}`;
  node.name = source.name;
  node.type = source.type;

  const ops = operatorsByPath.get(skel.path) || [];
  const visibilityOp = pickOp(ops, ['show-hide', 'overlay-layer']);
  const textOp = pickOp(ops, ['replace-text']);
  const swapOp = pickOp(ops, ['swap-instance']);
  const liftOp = pickOp(ops, ['lift-property']);

  const resolved = resolveVisible(skel, visibilityOp, state, samples, samplesById, transforms, resolutionNotes);
  node.visible = resolved.visible;

  const coveringObs = coveringPresenceObservation(skel, samples, samplesById, state);
  const obsNode = coveringObs ? nodeAtPath(coveringObs.tree, skel.presence[coveringObs.sampleId].path) : null;
  const visualEvidence = obsNode
    ? Object.fromEntries(OBSERVED_VISUAL_FIELDS.filter((key) => key !== 'visible' && obsNode[key] !== undefined).map((key) => [key, cloneJson(obsNode[key])]))
    : inferObservedVisualFields(skel, samples, samplesById, state);
  Object.assign(node, visualEvidence);
  if (source.type === 'TEXT') {
    node.characters = typeof obsNode?.characters === 'string'
      ? obsNode.characters
      : (typeof source.characters === 'string' ? source.characters : '');
  }

  if (source.type === 'INSTANCE' || typeof source.componentKey === 'string') {
    const componentKey = typeof obsNode?.componentKey === 'string'
      ? obsNode.componentKey
      : (typeof source.componentKey === 'string' ? source.componentKey : undefined);
    if (componentKey !== undefined) node.componentKey = componentKey;
  }

  const bindings = {};
  const refPresence = skel.presence[referenceSampleId];
  if (refPresence) {
    const refSample = samplesById.get(referenceSampleId);
    const refNode = refSample ? nodeAtPath(refSample.tree, refPresence.path) : null;
    if (refNode && isPlainObject(refNode.bindings)) Object.assign(bindings, refNode.bindings);
  }
  if (textOp) bindings.characters = textOp.prop;
  if (swapOp) bindings.component = swapOp.prop;
  if (liftOp && liftOp.property === 'visible') bindings.visible = liftOp.prop;
  if (Object.keys(bindings).length > 0) node.bindings = bindings;

  node.children = emitTree(skel.children, ctx, variantIndex);
  return node;
}

export function synthesizeComponentSet(input) {
  const assumptions = [];
  const faults = [];
  const source = isPlainObject(input) ? input : {};
  const samples = normalizeSamples(source.samples);
  for (const sample of samples) {
    for (const fault of sample.faults) {
      faults.push({ kind: fault.kind, sampleId: sample.sampleId, detail: `${fault.path}: ${fault.detail}` });
    }
  }

  const componentName = typeof source.componentName === 'string' ? source.componentName : '';
  const framework = isPlainObject(source.framework) ? source.framework : null;
  const grammarComponents = framework && isPlainObject(framework.componentGrammar) && Array.isArray(framework.componentGrammar.components)
    ? framework.componentGrammar.components
    : [];
  const grammarEntry = grammarComponents.find((c) => isPlainObject(c) && c.component === componentName) || null;
  if (framework && !grammarEntry) {
    assumptions.push({
      kind: 'grammar-entry-missing',
      detail: `framework carries no componentGrammar entry for '${componentName}'; falling back to observed states`,
    });
  }

  const alignment = alignSamples(samples);
  const inferred = inferOperators(alignment, samples, grammarEntry);
  assumptions.push(...inferred.assumptions);
  faults.push(...inferred.faults);

  const { states, axes, axisOrder } = enumerateStates(grammarEntry, samples, assumptions, faults);

  for (const sample of samples) {
    if (Object.keys(sample.state || {}).length === 0) continue;
    const hitForbidden = grammarEntry && Array.isArray(grammarEntry.forbiddenStates)
      && grammarEntry.forbiddenStates.some((f) => isPlainObject(f.values) && triggerMatchesState(f.values, sample.state));
    if (hitForbidden) {
      faults.push({ kind: 'forbidden-sample-state', sampleId: sample.sampleId, detail: `sample state ${canon(sample.state)} matches a forbidden state` });
    }
  }

  const meta = isPlainObject(source.meta) ? source.meta : {};
  const seed = hashValue({ samples: samples.map((s) => ({ id: s.sampleId, state: s.state, tree: s.tree })), componentName });
  const operatorsByPath = new Map();
  for (const operator of inferred.operators) {
    if (!operatorsByPath.has(operator.skeletonPath)) operatorsByPath.set(operator.skeletonPath, []);
    operatorsByPath.get(operator.skeletonPath).push(operator);
  }

  const samplesById = new Map(samples.map((s) => [s.sampleId, s]));
  const transforms = grammarEntry && Array.isArray(grammarEntry.transforms) ? grammarEntry.transforms : [];
  const fontsUnion = new Set();
  const depsMap = new Map();

  const variants = states.map((stateEntry, variantIndex) => {
    const resolutionNotes = [];
    const ctx = {
      samples,
      samplesById,
      operatorsByPath,
      state: stateEntry.values,
      transforms,
      resolutionNotes,
      referenceSampleId: alignment.referenceSampleId,
    };
    const tree = emitTree(alignment.skeleton, ctx, variantIndex);
    const seenNotes = new Set();
    for (const note of resolutionNotes) {
      const dedupKey = `${note.kind}:${note.skeletonPath}:${note.transformId ?? ''}`;
      if (seenNotes.has(dedupKey)) continue;
      seenNotes.add(dedupKey);
      if (note.kind === 'transform-evidence-conflict') {
        faults.push({
          kind: 'transform-evidence-conflict',
          skeletonPath: note.skeletonPath,
          transformId: note.transformId,
          state: stateEntry.values,
          detail: `sample evidence says visible=${note.evidence} but transform '${note.transformId}' says ${note.transformSays}; evidence wins`,
        });
        continue;
      }
      assumptions.push({
        kind: note.kind,
        skeletonPath: note.skeletonPath,
        state: stateEntry.values,
        detail: note.kind === 'defaulted-visibility'
          ? 'no sample evidence, transform or axis mapping covers this node+state; visibility defaulted'
          : `visibility generalized by axis mapping on '${note.axis}' beyond observed states`,
      });
    }
    const collect = (list) => {
      for (const node of list) {
        if (typeof node.fontName === 'string') fontsUnion.add(node.fontName);
        if (node.type === 'INSTANCE' && typeof node.componentKey === 'string' && node.componentKey.length > 0) {
          if (!depsMap.has(node.componentKey)) {
            depsMap.set(node.componentKey, { name: node.name, key: node.componentKey, remote: false, swapOnly: false });
          }
        }
        collect(node.children || []);
      }
    };
    collect(tree);

    const vp = {};
    for (const axis of axisOrder) vp[axis] = stateEntry.values[axis];
    for (const axis of Object.keys(stateEntry.values)) {
      if (!(axis in vp)) vp[axis] = stateEntry.values[axis];
    }
    const nameParts = axisOrder.length > 0
      ? axisOrder.map((axis) => `${axis}=${stateEntry.values[axis]}`)
      : Object.keys(vp).sort().map((axis) => `${axis}=${vp[axis]}`);

    return {
      key: `${seed.slice(0, 32)}v${variantIndex}`.slice(0, 40).padEnd(40, '0'),
      nodeId: `synth:${seed.slice(0, 8)}:${variantIndex}`,
      name: nameParts.join(', '),
      vp,
      exposed: [],
      fonts: [],
      clipsContent: false,
      tree,
    };
  });

  const fonts = [...fontsUnion].sort();
  for (const variant of variants) variant.fonts = fonts;

  const propDefs = {};
  let propIndex = 0;
  for (const axis of axes) {
    propDefs[`${axis.name}#syn:${propIndex}`] = {
      type: 'VARIANT', name: axis.name, options: Array.isArray(axis.values) ? [...axis.values] : [],
    };
    propIndex += 1;
  }
  const seenProps = new Set();
  for (const operator of inferred.operators) {
    if (!operator.prop || seenProps.has(operator.prop)) continue;
    if (operator.op === 'replace-text') {
      propDefs[`${operator.prop}#syn:${propIndex}`] = { type: 'TEXT', name: operator.prop };
      propIndex += 1;
    } else if (operator.op === 'swap-instance') {
      propDefs[`${operator.prop}#syn:${propIndex}`] = { type: 'INSTANCE_SWAP', name: operator.prop, preferredValues: [] };
      propIndex += 1;
    } else if (operator.op === 'lift-property' && operator.property === 'visible') {
      propDefs[`${operator.prop}#syn:${propIndex}`] = { type: 'BOOLEAN', name: operator.prop };
      propIndex += 1;
    }
    seenProps.add(operator.prop);
  }

  const component = {
    key: seed.slice(0, 40),
    nodeId: typeof meta.nodeId === 'string' ? meta.nodeId : `synth:${seed.slice(0, 8)}`,
    type: 'COMPONENT_SET',
    name: componentName,
    pageId: typeof meta.pageId === 'string' ? meta.pageId : '',
    propDefs,
    variants,
    root: null,
    deps: [...depsMap.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  };

  const doc = {
    schema: 'comp-doc/1',
    fileKey: typeof meta.fileKey === 'string' ? meta.fileKey : 'synthesized',
    observedAt: typeof meta.observedAt === 'string' ? meta.observedAt : '1970-01-01T00:00:00Z',
    pages: Array.isArray(meta.pages) ? meta.pages : [],
    components: [component],
    instanceUsage: [],
  };

  const validation = validateCompDoc(doc);

  return {
    ok: validation.ok === true,
    doc,
    component,
    alignment: alignment.report,
    operators: inferred.operators,
    assumptions,
    faults,
    validation: validation.ok ? { ok: true } : { ok: false, errors: validation.errors },
  };
}
