// Match built-in examples by exact release only. Unknown types start in generic JSON mode.
const fixtures = {
  'sha256:8b8c538f657ccef2d7da87837f5689e36c2b79174554976a7c8292de72086d1b': {
    title: 'Duration', kind: 'duration', icon: 'clock',
    base: { seconds: 900 }, input: '+15m', right: '*2', quick: ['+5m', '+15m', '*2', '1h 30m'],
    help: 'Try a relative edit like +5m, a multiplier like *2, or a value like 1h.',
    target: { seconds: 1800 }, edit: { kind: 'MinutesAdded', minutes: 15 },
    second: { kind: 'Multiplied', factor: 2 },
    editExamples: [
      ['Add 15 minutes', { seconds: 900 }, '+15m'],
      ['Double a duration', { seconds: 1200 }, '*2'],
      ['Set an exact value', { seconds: 450 }, '1h 30m'],
      ['Exceed a 20 minute limit', { seconds: 900 }, '+15m', { maxSeconds: 1200 }]
    ],
    mergeExamples: [
      ['Competing instructions', { seconds: 900 }, '+15m', '*2'],
      ['Combine two additions', { seconds: 900 }, '+15m', '+5m'],
      ['Exceed a shared limit', { seconds: 900 }, '+10m', '+10m', { maxSeconds: 1500 }],
      ['Require manual review', { seconds: 900 }, '+5m', '+15m', { autoResolveConflicts: false }]
    ]
  },
  'sha256:328f5b001fd29bc6cd142b9f790ea61b52c9f17f30ed956e1ab041e092da6b55': {
    title: 'TagSet', kind: 'tags', icon: 'tag',
    base: ['study'], input: 'work', right: 'ideas', quick: ['work', 'ideas', 'design', 'urgent'],
    help: 'Enter one tag, or use JSON to add or remove several tags at once.',
    target: ['study', 'work'], edit: { kind: 'TagsChanged', add: ['work'], remove: [] },
    second: { kind: 'TagsChanged', add: ['ideas'], remove: [] },
    editExamples: [
      ['Add a tag', ['study'], 'work'],
      ['Remove a tag', ['inbox', 'work'], { kind: 'TagsChanged', add: [], remove: ['inbox'] }],
      ['Add a duplicate', ['study'], 'study'],
      ['Exceed the tag limit', ['study'], 'work', { maxTags: 1 }]
    ],
    mergeExamples: [
      ['Combine two tags', ['study'], 'work', 'ideas'],
      ['Add versus remove', ['study'], 'work', { kind: 'TagsChanged', add: [], remove: ['work'] }],
      ['Exceed a shared limit', ['study'], 'work', 'ideas', { maxTags: 2 }],
      ['Require manual review', ['study'], 'ideas', 'work', { autoResolveConflicts: false }]
    ]
  }
};
const methods = {
  validate: ['value', 'settings'],
  interpret: ['current', 'input', 'settings'],
  apply: ['current', 'edit'],
  diff: ['previous', 'next'],
  merge: ['base', 'left', 'right', 'settings']
};

function fixture(item) {
  return fixtures[item.manifestDigest] ?? {
    title: item.name, icon: 'box', kind: 'generic', base: null, input: null, right: null,
    target: null, edit: null, second: null, quick: [],
    help: 'Enter an input accepted by this release. Use JSON for objects or arrays.',
    editExamples: [], mergeExamples: []
  };
}

function sampleArgs(item, method) {
  const { base, input, edit, target, second } = fixture(item);
  return {
    validate: [base, {}], interpret: [base, input, {}], apply: [base, edit],
    diff: [base, target], merge: [base, edit, second, {}]
  }[method];
}
