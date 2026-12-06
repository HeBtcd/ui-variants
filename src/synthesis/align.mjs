import { isPlainObject } from '../shared.mjs';

function indexIds(tree) {
  const counts = new Map();
  const walk = (list) => {
    for (const node of list) {
      if (typeof node.id === 'string' && node.id.length > 0) {
        counts.set(node.id, (counts.get(node.id) || 0) + 1);
      }
      walk(node.children || []);
    }
  };
  walk(tree);
  return counts;
}

function bindingSignature(node) {
  if (!isPlainObject(node.bindings)) return null;
  const keys = Object.keys(node.bindings).sort();
  if (keys.length === 0) return null;
  return keys.map((k) => `${k}=${node.bindings[k]}`).join('&');
}

function typeOrdinal(list, index) {
  let ordinal = 0;
  for (let i = 0; i < index; i += 1) {
    if (list[i].type === list[index].type) ordinal += 1;
  }
  return ordinal;
}

function makeSkeletonNode(node, parentPath, index) {
  return {
    node,
    parentPath,
    index,
    path: `${parentPath}/${index}`,
    presence: {},
    children: [],
  };
}

function materializeSubtree(skel, node, sampleId, pathPrefix) {
  skel.children = [];
  const children = node.children || [];
  for (let i = 0; i < children.length; i += 1) {
    const childPath = `${pathPrefix}/${i}`;
    const childSkel = makeSkeletonNode(children[i], skel.path, i);
    childSkel.presence[sampleId] = { path: childPath, confidence: 'sample-only', method: 'sample-only' };
    skel.children.push(childSkel);
    materializeSubtree(childSkel, children[i], sampleId, childPath);
  }
}

function insertAddition(skeletonList, skeletonParentPath, sNode, sampleId, samplePath, facts) {
  const index = skeletonList.length;
  const skel = makeSkeletonNode(sNode, skeletonParentPath, index);
  skel.presence[sampleId] = { path: samplePath, confidence: 'sample-only', method: 'sample-only' };
  skeletonList.push(skel);
  facts.push({
    kind: 'differential', sampleId, samplePath,
    skeletonPath: skel.path, nodeType: sNode.type,
  });
  materializeSubtree(skel, sNode, sampleId, samplePath);
}

function alignLevel(skeletonList, skeletonParentPath, sampleList, sampleId, samplePathPrefix, sampleIdCounts, refIdCounts, facts) {
  const usedSkeleton = new Set();
  const usedSample = new Set();
  const skeletonNodes = () => skeletonList.map((s) => s.node);

  const tryMatch = (method) => {
    for (let si = 0; si < sampleList.length; si += 1) {
      if (usedSample.has(si)) continue;
      const sNode = sampleList[si];
      const candidates = [];
      for (let ki = 0; ki < skeletonList.length; ki += 1) {
        if (usedSkeleton.has(ki)) continue;
        const kNode = skeletonList[ki].node;
        if (method === 'id') {
          if (
            sNode.id !== null && kNode.id !== null && sNode.id === kNode.id
            && sampleIdCounts.get(sNode.id) === 1 && refIdCounts.get(kNode.id) === 1
          ) candidates.push(ki);
        } else if (method === 'binding') {
          const sSig = bindingSignature(sNode);
          const kSig = bindingSignature(kNode);
          if (sSig !== null && sSig === kSig) candidates.push(ki);
        } else if (method === 'positional') {
          if (sNode.type === kNode.type && typeOrdinal(sampleList, si) === typeOrdinal(skeletonNodes(), ki)) {
            candidates.push(ki);
          }
        }
      }
      const samplePath = `${samplePathPrefix}/${si}`;
      if (candidates.length === 1) {
        const ki = candidates[0];
        usedSkeleton.add(ki);
        usedSample.add(si);
        skeletonList[ki].presence[sampleId] = { path: samplePath, confidence: method, method };
        facts.push({
          kind: 'match', method, confidence: method,
          skeletonPath: skeletonList[ki].path, sampleId, samplePath,
          nodeType: sNode.type,
        });
        alignLevel(skeletonList[ki].children, skeletonList[ki].path, sNode.children || [], sampleId, samplePath, sampleIdCounts, refIdCounts, facts);
      } else if (candidates.length > 1) {
        usedSample.add(si);
        facts.push({
          kind: 'ambiguous', method, sampleId, samplePath,
          candidates: candidates.map((ki) => skeletonList[ki].path),
          nodeType: sNode.type,
        });
        insertAddition(skeletonList, skeletonParentPath, sNode, sampleId, samplePath, facts);
      }
    }
  };

  tryMatch('id');
  tryMatch('binding');
  tryMatch('positional');

  for (let si = 0; si < sampleList.length; si += 1) {
    if (usedSample.has(si)) continue;
    const samplePath = `${samplePathPrefix}/${si}`;
    insertAddition(skeletonList, skeletonParentPath, sampleList[si], sampleId, samplePath, facts);
  }
}

function countTree(tree) {
  let count = 0;
  const walk = (list) => {
    for (const node of list) {
      count += 1;
      walk(node.children || []);
    }
  };
  walk(tree);
  return count;
}

export function alignSamples(samples) {
  const facts = [];
  if (!Array.isArray(samples) || samples.length === 0) {
    return {
      referenceSampleId: null,
      skeleton: [],
      facts,
      report: {
        matches: [], lowConfidence: [], ambiguous: [], differential: [],
        stats: { samples: 0, skeletonNodes: 0, highConfidence: 0, lowConfidence: 0, ambiguous: 0, differential: 0 },
      },
    };
  }

  let reference = samples[0];
  let referenceCount = countTree(reference.tree);
  for (const sample of samples.slice(1)) {
    const count = countTree(sample.tree);
    if (count > referenceCount) {
      reference = sample;
      referenceCount = count;
    }
  }

  const refIdCounts = indexIds(reference.tree);

  const buildSkeleton = (list, parentPath) => list.map((node, index) => {
    const skel = makeSkeletonNode(node, parentPath, index);
    skel.presence[reference.sampleId] = {
      path: `${parentPath}/${index}`, confidence: 'reference', method: 'reference',
    };
    skel.children = buildSkeleton(node.children || [], skel.path);
    return skel;
  });
  const skeleton = buildSkeleton(reference.tree, '');

  for (const sample of samples) {
    if (sample.sampleId === reference.sampleId) continue;
    const sampleIdCounts = indexIds(sample.tree);
    alignLevel(skeleton, '', sample.tree, sample.sampleId, '', sampleIdCounts, refIdCounts, facts);
  }

  const matches = facts.filter((f) => f.kind === 'match');
  const lowConfidence = matches.filter((f) => f.confidence === 'positional');
  const ambiguous = facts.filter((f) => f.kind === 'ambiguous');

  const allSampleIds = samples.map((s) => s.sampleId);
  const differential = [];
  let skeletonNodes = 0;
  const walk = (list) => {
    for (const skel of list) {
      skeletonNodes += 1;
      const presentIn = Object.keys(skel.presence);
      const absentFrom = allSampleIds.filter((id) => !skel.presence[id]);
      if (absentFrom.length > 0) {
        differential.push({
          skeletonPath: skel.path,
          nodeType: skel.node.type,
          presentIn,
          absentFrom,
        });
      }
      walk(skel.children);
    }
  };
  walk(skeleton);

  return {
    referenceSampleId: reference.sampleId,
    skeleton,
    facts,
    report: {
      matches,
      lowConfidence,
      ambiguous,
      differential,
      stats: {
        samples: samples.length,
        skeletonNodes,
        highConfidence: matches.filter((f) => f.confidence === 'id' || f.confidence === 'binding').length,
        lowConfidence: lowConfidence.length,
        ambiguous: ambiguous.length,
        differential: differential.length,
      },
    },
  };
}

export function walkSkeleton(skeleton, visit, parentPath = '') {
  for (const skel of skeleton) {
    visit(skel, parentPath);
    walkSkeleton(skel.children, visit, skel.path);
  }
}
