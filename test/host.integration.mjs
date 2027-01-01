import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { createNotebook, destination, entries, submitText, scopeFor } from '../common/library.js';
import { model, track } from '../common/text.js';
import { editableReleases, editorFor } from '../table/editors.js';
const {
  PIMS_TEST_HOST: root,
  PIMS_TEST_DATABASE_URL: url,
  PIMS_TEST_STRING_TYPES: dir,
  PIMS_TEST_STRING_FINGERPRINT: fp
} = process.env;
test(
  'RENDER-08–10 real signed text, permissions, edits and reopening',
  { skip: !root || !url || !dir || !fp },
  async (t) => {
    const load = (path) => import(pathToFileURL(resolve(root, path)));
    const { loadTypes } = await load('host/types/registry.js');
    const { isolatedStore, session, request } = await load('test/support.js');
    const types = await loadTypes(dir, fp);
    const workspace = randomUUID(),
      start = await isolatedStore(t);
    const { app } = await start(workspace, 'owner', types);
    const modern = !!(await app.inject({ url: '/openapi.json' })).json().paths['/v1/views'];
    const owner = await session(app, 'owner', scopeFor(modern, false));
    const guest = await session(app, 'guest', scopeFor(modern, false));
    const api = (path, method = 'GET', data) =>
      request(
        app,
        method,
        path,
        owner,
        data,
        method === 'POST' && !path.endsWith('/proposals') ? 201 : 200
      );
    const releases = editableReleases((await api('/v1/types')).packages);
    for (const name of ['string', 'tag-set', 'milliseconds'])
      assert.ok(
        releases.some((x) => x.name === name),
        name
      );
    const id = await createNotebook(api, releases, 'Notes');
    const rootPath = '/v1/tables/' + id;
    let table = await api(rootPath);
    const field = destination(table, releases);
    assert.equal(field.name, 'Body');
    const value = 'Daily plans\n\n## First\n- A soft pencil 🖊\n- Paper';
    const row = await api(rootPath + '/rows', 'POST', { values: { [field.id]: value } });
    const [page] = entries(table, (await api(rootPath + '/rows')).rows, releases);
    assert.equal(page.value, value);
    const cell = await api(page.path);
    Object.assign(page, { version: cell.version, present: cell.state.present });
    const draft = model(value);
    track(draft, value.replace('pencil', 'brush'), {});
    track(draft, draft.value + '\n- Ink', {});
    const receipt = await submitText(api, page, draft);
    assert.equal(receipt.decision.outcome, 'applied');
    const before = await api(page.path);
    assert.equal(before.state.value, draft.value);
    assert.equal(before.history.length, 2);
    await request(
      app,
      'POST',
      page.path + '/proposals',
      guest,
      {
        proposalId: randomUUID(),
        revision: 1,
        baseVersion: 2,
        inputs: [{ kind: 'append', text: 'DENIED' }]
      },
      404
    );
    assert.deepEqual(await api(page.path), before);
    for (const name of ['tag-set', 'milliseconds']) {
      const { id, version, digest, manifestDigest } = releases.find((x) => x.name === name);
      const f = await api(rootPath + '/fields', 'POST', {
        name,
        binding: {
          pin: { id, version, digest, manifestDigest },
          settings: {},
          required: false,
          approval: 'automatic'
        }
      });
      assert.equal(editorFor(f, releases), name);
      const path = rootPath + '/rows/' + row.id + '/cells/' + f.id;
      const post = (payload) =>
        api(path + '/proposals', 'POST', { proposalId: randomUUID(), revision: 1, ...payload });
      await post({ baseVersion: 0, initialize: name === 'tag-set' ? ['red'] : { milliseconds: 1000 } });
      await post({
        baseVersion: 1,
        inputs: name === 'tag-set' ? ['gold'] : [{ kind: 'adjust', milliseconds: -100 }]
      });
      assert.deepEqual(
        (await api(path)).state.value,
        name === 'tag-set' ? ['gold', 'red'] : { milliseconds: 900 }
      );
    }
    const reopened = await start(workspace, 'owner', await loadTypes(dir, fp));
    assert.deepEqual(await request(reopened.app, 'GET', page.path, owner), before);
    console.log('Signed text and typed writes passed on ' + (modern ? 'view scopes' : 'table scopes'));
  }
);
