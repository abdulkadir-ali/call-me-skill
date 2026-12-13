import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, createClient } from '../skills/call-me/scripts/lib/api.mjs';

function fakeFetch(responses) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return { ok: r.status < 400, status: r.status, text: async () => (r.body === undefined ? '' : JSON.stringify(r.body)) };
  };
  return { fetchImpl, seen };
}
const noSleep = async () => {};

test('sends the API key header and JSON body', async () => {
  const { fetchImpl, seen } = fakeFetch([{ status: 200, body: { success: true, conversation_id: 'c1' } }]);
  const c = createClient({ apiKey: 'sk_secret', apiBase: 'https://x', fetchImpl, sleep: noSleep });
  const res = await c.outboundCall({ agent_id: 'a' });
  assert.equal(res.conversation_id, 'c1');
  assert.equal(seen[0].url, 'https://x/v1/convai/twilio/outbound-call');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.headers['xi-api-key'], 'sk_secret');
  assert.deepEqual(JSON.parse(seen[0].init.body), { agent_id: 'a' });
});

test('retries GET on 503 and 429', async () => {
  const { fetchImpl, seen } = fakeFetch([{ status: 503 }, { status: 429 }, { status: 200, body: [] }]);
  const c = createClient({ apiKey: 'k', apiBase: 'https://x', fetchImpl, sleep: noSleep });
  assert.deepEqual(await c.listPhoneNumbers(), []);
  assert.equal(seen.length, 3);
});

test('never retries POST (would place a second call)', async () => {
  const { fetchImpl, seen } = fakeFetch([{ status: 503 }, { status: 200, body: {} }]);
  const c = createClient({ apiKey: 'k', apiBase: 'https://x', fetchImpl, sleep: noSleep });
  await assert.rejects(c.outboundCall({}), (e) => e instanceof ApiError && e.status === 503);
  assert.equal(seen.length, 1);
});

test('401 gives a helpful message without leaking the key', async () => {
  const { fetchImpl } = fakeFetch([{ status: 401, body: { detail: { status: 'invalid_api_key', message: 'Invalid API key' } } }]);
  const c = createClient({ apiKey: 'sk_supersecretvalue', apiBase: 'https://x', fetchImpl, sleep: noSleep });
  await assert.rejects(c.listPhoneNumbers(), (e) => {
    assert.match(e.message, /HTTP 401/);
    assert.match(e.message, /Invalid API key/);
    assert.doesNotMatch(e.message, /supersecret/);
    return true;
  });
});

test('422 validation details are flattened', async () => {
  const { fetchImpl } = fakeFetch([{ status: 422, body: { detail: [{ loc: ['body', 'to_number'], msg: 'invalid number' }] } }]);
  const c = createClient({ apiKey: 'k', apiBase: 'https://x', fetchImpl, sleep: noSleep });
  await assert.rejects(c.outboundCall({}), /body\.to_number: invalid number/);
});

test('network errors on POST surface as ApiError status 0', async () => {
  const { fetchImpl } = fakeFetch([new Error('ECONNRESET')]);
  const c = createClient({ apiKey: 'k', apiBase: 'https://x', fetchImpl, sleep: noSleep });
  await assert.rejects(c.outboundCall({}), (e) => e instanceof ApiError && e.status === 0);
});
