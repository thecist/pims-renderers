import {stops} from './graphemes.js';
// DOM ranges use UTF-16. Drafts and committed history use code points. Translate
// only new public inputs, once, using the value immediately before each edit.
export const lengthOf = (s) => s.length - (s.match(/[\udc00-\udfff]/g)?.length ?? 0);
export function validate(s, cfg = {}, graphemes = false) {
  if (typeof s !== 'string' || /[\ud800-\udfff]/u.test(s))
    throw Error('Finish entering the character before saving.');
  // The reviewed visible-character release checks its own domain and
  // supplies the rejection. Keep legacy preflight for the older pins.
  if (graphemes) return s;
  if (cfg.allowNewlines === false && /[\r\n\u0085\u2028\u2029]/u.test(s))
    throw Error('This field takes a single line.');
  const n = lengthOf(s),
    max = cfg.maxLength ?? 65536;
  if (n < (cfg.minLength ?? 0) || n > max)
    throw Error('Use between ' + (cfg.minLength ?? 0) + ' and ' + max + ' Unicode code points.');
  return s;
}
export function changeAt(prev, next, hint, cfg = {}, graphemes = false) {
  if (prev === next) return;
  let { from, to, insert } = hint ?? {};
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < from ||
    to > prev.length ||
    prev.slice(0, from) + insert + prev.slice(to) !== next
  ) {
    from = 0;
    while (from < prev.length && from < next.length && prev[from] === next[from]) from++;
    let end = next.length;
    to = prev.length;
    while (to > from && end > from && prev[to - 1] === next[end - 1]) {
      to--;
      end--;
    }
  }
  // Widen only to valid pre-state boundaries, including selections inside a cluster.
  if (graphemes) {
    const points = Array.from(prev);
    const edges = stops(prev);
    let left=0, right=0, offset=0;
    for (let i=0; i<edges.length; i++) {
      for (let j=edges[i-1] ?? 0; j<edges[i]; j++) offset+=points[j].length;
      if (offset<=from) left=offset;
      if (offset>=to) { right=offset; break; }
    }
    from=left;
    to=right;
  } else if (cfg.useGraphemeClusters) {
    if (!Intl.Segmenter) throw Error('This device cannot edit by grapheme.');
    const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(prev);
    if (from < prev.length) from = segments.containing(from).index;
    if (to > 0) {
      const last = segments.containing(to - 1);
      to = last.index + last.segment.length;
    }
  } else {
    if (/[\udc00-\udfff]/.test(prev[from] ?? '')) from--;
    if (/[\udc00-\udfff]/.test(prev[to] ?? '')) to++;
  }
  const start = lengthOf(prev.slice(0, from)),
    end = start + lengthOf(prev.slice(from, to));
  const text = next.slice(from, next.length - (prev.length - to));
  if (start === end) return { kind: 'insert', at: start, text };
  return text ? { kind: 'replace', start, end, text } : { kind: 'delete', start, end };
}
export function replay(base, ops) {
  for (const op of ops) {
    const a = Array.from(base),
      pos = op.kind === 'append' ? a.length : op.kind === 'prepend' ? 0 : (op.at ?? op.start);
    if (pos < 0 || pos > a.length || op.end > a.length)
      throw Error('Revise this change from the current value.');
    base = a.slice(0, pos).join('') + (op.text ?? '') + a.slice(op.end ?? pos).join('');
  }
  return base;
}
function convert(base, ops, toPublic) {
  return ops.map(op => {
    const edges = stops(base);
    function position(index) {
      const n = toPublic ? edges.indexOf(index) : edges[index];
      if (!Number.isSafeInteger(index) || !Number.isSafeInteger(n) || n<0)
        throw Error('Select a whole character in the current text.');
      return n;
    }
    const mapped = op.kind==='insert' ? {...op,at:position(op.at)}
      : 'start' in op ? {...op,start:position(op.start),end:position(op.end)} : {...op};
    base = replay(base,[toPublic ? op : mapped]);
    return mapped;
  });
}
export function publicInputs(m, ops=m.ops) {
  return m.graphemes ? convert(m.base,ops,true) : structuredClone(ops);
}
export function fromInputs(base, inputs, graphemes) {
  return model(base,graphemes ? convert(base,inputs,false) : inputs,graphemes);
}
export function model(base = '', ops = [], graphemes = false) {
  return { base, value: replay(base, ops), ops: structuredClone(ops), typed: false,
    ...(graphemes ? {graphemes:true} : {}) };
}
export function track(m, value, cfg = {}, hint) {
  const edit = changeAt(m.value, value, hint, cfg, m.graphemes);
  if (!edit) return;
  const last = m.ops.at(-1);
  // Coalesce only adjacent keystrokes in a single insertion run. Paste, undo,
  // replacements and selection changes remain distinct gestures.
  if (
    !m.pending &&
    m.typed &&
    hint?.typed &&
    edit.kind === 'insert' &&
    last?.kind === 'insert' &&
    edit.at === last.at + lengthOf(last.text)
  )
    last.text += edit.text;
  else m.ops.push(edit);
  m.typed = !!hint?.typed;
  m.value = value;
  m.touched = true;
}
export function observeChanges(input, changed) {
  let hint, deletion;
  input.onbeforeinput = (e) => {
    const from = input.selectionStart,
      to = input.selectionEnd;
    deletion = from === to && ['deleteContentBackward','deleteContentForward'].includes(e.inputType)
      ? {backward:e.inputType==='deleteContentBackward',length:input.value.length} : undefined;
    hint = { from, to, insert: e.data ?? '', typed: e.inputType === 'insertText' };
  };
  input.oninput = () => {
    const selection = hint;
    // A single backspace can remove many UTF-16 units. Retain the original
    // cursor even when two identical clusters make a suffix diff ambiguous.
    if (deletion) {
      const width = deletion.length - input.value.length;
      if (deletion.backward) selection.from -= width;
      else selection.to += width;
    }
    deletion = undefined;
    hint = undefined;
    changed(input.value, selection);
  };
}
export function observe(input, m, cfg, changed) {
  observeChanges(input, (value, selection) => {
    track(m, value, cfg, selection);
    changed();
  });
}
