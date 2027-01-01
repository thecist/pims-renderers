import { editorFor, releaseFor } from './editors.js';
import { validate, replay, publicInputs } from './text.js';

export const writable = (access) => access === 'owner' || access === 'write';
export const scopeFor = (modern, manage) =>
  modern ? 'read:view write:view' + (manage ? ' manage:grants' : '') : 'tables:read tables:write';
export const consoleScope = (modern,features) => scopeFor(modern,true) +
  (modern && features.actions?' run:action configure:action':'') +
  (modern && features.delivery?' subscribe:view configure:delivery':'');
export const baseFor = (id) => '/v1/tables/' + encodeURIComponent(id);
export const scan = (table, releases) =>
  table.fields.filter(
    (f) =>
      editorFor(f, releases) === 'string' &&
      (releaseFor(f,releases)?.shared || !f.typeRef.settings.useGraphemeClusters || !!Intl.Segmenter)
  );
export function destination(table, releases) {
  if (!writable(table.access)) return;
  const possible = scan(table, releases).filter(
    (f) =>
      !releaseFor(f,releases)?.shared && f.typeRef.settings.allowNewlines !== false &&
      !table.fields.some((t) => t.id !== f.id && t.typeRef?.required !== false)
  );
  // Never guess a destination among equally suitable fields.
  return possible.length === 1
    ? possible[0]
    : possible.find(
        (f) => /^body$/i.test(f.name) && possible.filter((x) => /^body$/i.test(x.name)).length === 1
      );
}
export function entries(table, rows, releases) {
  const result = [],
    fields = scan(table, releases);
  for (const row of rows)
    for (const field of fields) {
      if (!Object.hasOwn(row.values, field.id) || typeof row.values[field.id] !== 'string') continue;
      const path =
        baseFor(table.id) +
        '/rows/' +
        encodeURIComponent(row.id) +
        '/cells/' +
        encodeURIComponent(field.id);
      const shared=releaseFor(field,releases)?.shared;
      result.push({
        ...(shared ? {shared} : {}),
        path,
        id: path,
        rowId: row.id,
        access: table.access,
        field,
        view: table.id,
        source: table.name + (table.fields.length > 1 ? ' · ' + field.name : ''),
        value: row.values[field.id]
      });
    }
  return result;
}
export async function createNotebook(api, releases, name) {
  const release = releases.find((p) => !p.shared && p.name === 'string');
  if (!release) throw Error('This host needs a supported signed String release.');
  const { id, version, digest, manifestDigest } = release;
  const table = await api('/v1/tables', 'POST', { name });
  try {
    await api(baseFor(table.id) + '/fields', 'POST', {
      name: 'Body',
      binding: {
        pin: { id, version, digest, manifestDigest },
        settings: {},
        required: true,
        approval: 'automatic'
      }
    });
  } catch (error) {
    throw Error(
      'The notebook was created without its Body field. Finish setup in Console. ' + error.message
    );
  }
  return table.id;
}
export function portion(draft, settings) {
  const ops = draft.ops.slice(0, 64);
  return { ops, value: validate(replay(draft.base, ops), settings, draft.graphemes), rest: draft.ops.slice(ops.length) };
}
export async function submitText(api, item, draft, part) {
  if (!writable(item.access)) throw Error('Read only. Your original is unchanged.');
  if (item.shared && !item.present) throw Error('This operation needs an existing text value.');
  const value = validate(part?.value ?? draft.value, item.field.typeRef.settings, draft.graphemes);
  if (!draft.pending) {
    if (item.present && !draft.ops.length) throw Error('No changes to submit.');
    const ops = part?.ops ?? draft.ops;
    if (item.present && ops.length > 64) throw Error('Confirm the first 64 edits before submitting.');
    const change = item.present ? { inputs: publicInputs(draft,ops) } : { initialize: value };
    if (item.shared && change.inputs.some(input=>!item.shared.some(op=>op.kind===input.kind))) {
      throw Error('This field does not support every edit in the draft. Your text is still here.');
    }
    draft.pending = {
      proposalId: crypto.randomUUID(),
      revision: 1,
      baseVersion: item.version,
      ...change
    };
  }
  try {
    const result = await api(item.path + '/proposals', 'POST', draft.pending);
    delete draft.pending;
    return result;
  } catch (e) {
    if ([400, 403, 404, 409, 422].includes(e.status)) delete draft.pending;
    throw e;
  }
}
