import { fromInputs, publicInputs, observe, validate } from '../common/text.js';
import {stops} from '../common/graphemes.js';
export function initial(kind, state, restore, graphemes = false) {
  if (kind === 'string') {
    const start = state.present ? state.value : (restore ?? '');
    return {
      ...fromInputs(start, state.present && Array.isArray(restore) ? restore : [],graphemes),
      touched: restore !== undefined
    };
  }
  const edit = state.present ? restore?.[0] : restore;
  return { mode: edit?.kind ?? 'set', amount: edit?.milliseconds?.toString() ?? '', previous: restore };
}
export function formatMs(value) {
  const ms = Math.abs(value),
    s = Math.floor(ms / 1000);
  return (
    (value < 0 ? '−' : '') +
      [
        [Math.floor(s / 3600), 'h'],
        [Math.floor(s / 60) % 60, 'm'],
        [s % 60, 's'],
        [ms % 1000, 'ms']
      ]
        .filter(([n]) => n)
        .map(([n, u]) => n + u)
        .join(' ') || '0ms'
  );
}
function element(name, text) {
  const el = document.createElement(name);
  if (text !== undefined) el.textContent = text;
  return el;
}
export function advancedControl(kind, name, m, field, base, changed) {
  const cfg = field.typeRef.settings,
    wrap = element('div');
  wrap.className = 'advanced';
  if (kind === 'string') {
    const single = cfg.allowNewlines === false;
    const input = element(single ? 'input' : 'textarea');
    input.setAttribute('aria-label', name);
    input.value = m.value;
    input.placeholder = single ? 'Single line' : 'Write text…';
    if (!single) input.rows = base === undefined ? 2 : 6;
    const meter = element('small');
    const refresh = () => {
      const used = m.graphemes ? stops(m.value).length-1 : Array.from(m.value).length;
      const max = cfg.maxLength ?? 65536;
      meter.textContent = used + ' / ' + max +
        (m.graphemes ? (max === 1 ? ' visible character' : ' visible characters') : ' code points');
    };
    observe(input, m, cfg, () => {
      changed();
      refresh();
    });
    refresh();
    wrap.append(input, meter);
    if (base === undefined) {
      const empty = element('button', 'Use empty string');
      empty.type = 'button';
      empty.className = 'secondary';
      empty.onclick = () => {
        input.value = '';
        input.dispatchEvent(new Event('input'));
        m.touched = true;
        meter.textContent = 'Empty string selected';
      };
      wrap.append(empty);
    }
    return {
      element: wrap,
      read: () => {
        if (base === undefined && !m.touched) return undefined;
        validate(m.value, cfg, m.graphemes);
        if (m.ops.length > 64 && base !== undefined) throw Error('Queue up to 64 edits at once.');
        return base === undefined ? m.value : publicInputs(m);
      }
    };
  }
  const mode = element('select');
  mode.setAttribute('aria-label', name + ' operation');
  mode.add(new Option('Set', 'set'));
  mode.add(new Option('Adjust by', 'adjust'));
  mode.value = m.mode;
  const input = element('input');
  input.setAttribute('aria-label', name + ' milliseconds');
  input.placeholder = 'Milliseconds';
  input.value = m.amount;
  const preview = element('small');
  function update() {
    m.amount = input.value;
    m.mode = mode.value;
    changed();
    preview.textContent = /^-?\d+$/.test(input.value)
      ? formatMs(Number(input.value))
      : 'Enter whole milliseconds.';
  }
  input.oninput = mode.onchange = update;
  if (base !== undefined) wrap.append(mode);
  wrap.append(input, preview);
  return {
    element: wrap,
    read: () => {
      if (!m.amount) return undefined;
      const milliseconds = Number(m.amount);
      const amount = milliseconds + (m.mode === 'adjust' ? (base?.milliseconds ?? 0) : 0);
      if (
        !/^-?\d+$/.test(m.amount) ||
        !Number.isSafeInteger(amount) ||
        amount < 0 ||
        amount > (cfg.maxMilliseconds ?? Number.MAX_SAFE_INTEGER)
      )
        throw Error('Use whole milliseconds within the permitted range.');
      return base === undefined ? { milliseconds } : [{ kind: m.mode, milliseconds }];
    }
  };
}
export function options(root, kind, graphemes = false) {
  const text = kind === 'string',
    options = [];
  const add = (label, key, value) => {
    const line = element('label', label),
      input = element('input');
    if (typeof value === 'boolean') {
      input.type = 'checkbox';
      input.checked = value;
      line.className = 'check';
    } else {
      input.type = 'number';
      input.min = 0;
      input.placeholder = value;
    }
    line.append(input);
    root.append(line);
    options.push([key, input]);
  };
  if (text) {
    add(graphemes ? 'Minimum visible characters' : 'Minimum length', 'minLength', '0');
    add(graphemes ? 'Maximum visible characters' : 'Maximum length', 'maxLength', '65536');
    add('Allow line breaks', 'allowNewlines', true);
    if (!graphemes) add('Use grapheme clusters', 'useGraphemeClusters', false);
  } else {
    add('Maximum milliseconds', 'maxMilliseconds', 'No limit');
    const label = element('label', 'Stale proposals'),
      select = element('select');
    select.add(new Option('Require latest version', 'requireLatestVersion'));
    select.add(new Option('Use latest submission', 'latestSubmission'));
    label.append(select);
    root.append(label);
    options.push(['strategy', select]);
  }
  add('Resolve conflicts automatically', 'autoResolveConflicts', !text);
  return () =>
    Object.fromEntries(
      options
        .filter(([, i]) => i.value !== '')
        .map(([k, i]) => [
          k,
          i.type === 'checkbox' ? i.checked : i.type === 'number' ? i.valueAsNumber : i.value
        ])
    );
}
