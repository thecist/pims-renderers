import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { finishSignIn, signInUrl, signOutUrl } from './cognito.js';

const config = {
  domain: 'https://example.auth.us-west-2.amazoncognito.com',
  issuer: 'https://cognito-idp.us-west-2.amazonaws.com/us-west-2_Example',
  host: 'http://127.0.0.1:8081',
  clientId: 'abc123'
};
const redirect = 'http://127.0.0.1:4174/';

async function begin() {
  const items = new Map();
  const storage = {
    setItem: (k, v) => items.set(k, v),
    getItem: k => items.get(k) ?? null,
    removeItem: k => items.delete(k)
  };
  const url = await signInUrl(config, redirect, storage);
  const params = url.searchParams;
  const callback = new URLSearchParams({ state: params.get('state'), code: 'once' });
  // Signature validation is exercised separately in the PIMS host suite.
  function reply(overrides = {}) {
    const claims = {
      iss: config.issuer, aud: config.clientId, nonce: params.get('nonce'),
      token_use: 'id', exp: Math.floor(Date.now() / 1000) + 300,
      sub: 'unique-subject', 'cognito:username': 'reader', ...overrides
    };
    const jwt = 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature';
    return Response.json({ id_token: jwt, access_token: 'discard', refresh_token: 'discard' });
  }
  return { url, params, callback, storage, items, reply };
}

test('one-time S256 authorization code exchange returns just the identity for PIMS', async () => {
  const { url, params, callback, storage, items, reply } = await begin();
  assert.equal(url.origin + url.pathname, config.domain + '/oauth2/authorize');
  assert.equal(params.get('response_type'), 'code');
  assert.equal(params.get('redirect_uri'), redirect);
  assert.equal(params.get('scope'), 'openid');
  assert.equal(params.get('prompt'), 'login');
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.ok(!params.has('code_verifier'));
  const send = async (target, options) => {
    assert.equal(items.size, 0);
    assert.equal(target, config.domain + '/oauth2/token');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    const body = options.body;
    assert.equal(body.get('code'), 'once');
    assert.equal(body.get('client_id'), config.clientId);
    assert.equal(body.get('redirect_uri'), redirect);
    assert.equal(body.get('grant_type'), 'authorization_code');
    const challenge = createHash('sha256').update(body.get('code_verifier')).digest('base64url');
    assert.equal(challenge, params.get('code_challenge'));
    return reply();
  };
  const identity = await finishSignIn(config, redirect, callback, storage, send);
  assert.equal(identity.username, 'reader');
  assert.equal(identity.subject, 'unique-subject');
  assert.deepEqual(Object.keys(identity).sort(), ['jwt', 'subject', 'username']);
  assert.equal(items.size, 0);
  await assert.rejects(finishSignIn(config, redirect, callback, storage, send), /expired/);
  const logout = signOutUrl(config, redirect);
  assert.equal(logout.origin + logout.pathname, config.domain + '/logout');
  assert.equal(logout.searchParams.get('logout_uri'), redirect);
  assert.equal(logout.searchParams.get('client_id'), config.clientId);
});

test('stale, mismatched or ambiguous callbacks never send a code', async () => {
  for (const change of ['state', 'duplicate state', 'duplicate code', 'error', 'host', 'timeout']) {
    const { callback, storage, items } = await begin();
    const current = { ...config };
    if (change === 'state') callback.set('state', 'unrelated');
    if (change === 'duplicate state') callback.append('state', 'second');
    if (change === 'duplicate code') callback.append('code', 'second');
    if (change === 'error') callback.set('error', 'access_denied');
    if (change === 'host') current.host = 'https://other.example';
    if (change === 'timeout') {
      const [[key, value]] = items;
      items.set(key, JSON.stringify({ ...JSON.parse(value), deadline: Date.now() - 1 }));
    }
    let sent = false;
    await assert.rejects(finishSignIn(current, redirect, callback, storage, () => { sent = true; }));
    assert.equal(sent, false);
    assert.equal(items.size, 0);
  }
});

test('reject the wrong token type, nonce, audience, issuer, expiry or missing subject', async () => {
  for (const claims of [{ token_use: 'access' }, { nonce: 'other' }, { aud: 'other' },
    { iss: 'other' }, { exp: 1 }, { sub: '' }]) {
    const { callback, storage, reply } = await begin();
    await assert.rejects(finishSignIn(config, redirect, callback, storage, () => reply(claims)),
      /did not match/);
  }
});
