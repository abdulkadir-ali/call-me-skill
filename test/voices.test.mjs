import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../skills/call-me/scripts/lib/api.mjs';
import { listVoices, setVoice } from '../skills/call-me/scripts/lib/voices.mjs';
import { baseConfig, tempDir } from './helpers.mjs';

const ACCOUNT = [
  { voice_id: 'v_rachel', name: 'Rachel', category: 'premade', labels: { gender: 'female', accent: 'american' }, preview_url: 'https://p/r.mp3' },
  { voice_id: 'v_adam', name: 'Adam', category: 'premade', labels: { gender: 'male' } },
  { voice_id: 'v_adams_clone', name: 'Adams clone', category: 'cloned', labels: {} },
];
const LIBRARY = [
  { public_owner_id: 'owner1', voice_id: 'lib_free', name: 'Priya', accent: 'indian', gender: 'female', free_users_allowed: true },
  { public_owner_id: 'owner2', voice_id: 'lib_paid', name: 'Narrator Pro', free_users_allowed: false },
  { public_owner_id: 'owner3', voice_id: 'lib_mod', name: 'Moderated', free_users_allowed: true, live_moderation_enabled: true },
];

function voiceClient({ tier = 'starter', used = 0, limit = 10, addError, updateError } = {}) {
  const calls = [];
  return {
    calls,
    getSubscription: async () => ({ tier, voice_slots_used: used, voice_limit: limit }),
    getAgent: async () => ({ conversation_config: { tts: { voice_id: 'v_rachel', model_id: 'eleven_flash_v2', stability: 0.5 } } }),
    searchVoices: async ({ search, voiceIds } = {}) => {
      calls.push(['searchVoices', { search, voiceIds }]);
      if (voiceIds) return { voices: ACCOUNT.filter((v) => voiceIds.includes(v.voice_id)) };
      const s = (search || '').toLowerCase();
      return { voices: ACCOUNT.filter((v) => v.name.toLowerCase().includes(s)) };
    },
    searchLibrary: async ({ search } = {}) => {
      calls.push(['searchLibrary', search]);
      const s = (search || '').toLowerCase();
      return { voices: LIBRARY.filter((v) => !s || v.name.toLowerCase().includes(s) || v.voice_id === search) };
    },
    addSharedVoice: async (owner, id, name) => {
      calls.push(['addSharedVoice', owner, id, name]);
      if (addError) throw addError;
      return { voice_id: `added_${id}` };
    },
    updateAgent: async (id, body) => {
      calls.push(['updateAgent', id, body]);
      if (updateError) throw updateError;
      return {};
    },
  };
}
const deps = (client) => ({ makeClient: () => client });
const cfg = () => baseConfig(tempDir());

test('voices lists account voices with plan info and marks the current one', async () => {
  const res = await listVoices(cfg(), {}, deps(voiceClient()));
  assert.equal(res.plan.tier, 'starter');
  assert.equal(res.plan.slots_left, 10);
  assert.equal(res.voices.find((v) => v.current).name, 'Rachel');
  assert.equal(res.voices[0].preview_url, 'https://p/r.mp3');
});

test('voices --library flags paid-only and moderated voices for a free user', async () => {
  const res = await listVoices(cfg(), { library: true }, deps(voiceClient({ tier: 'free' })));
  const by = Object.fromEntries(res.voices.map((v) => [v.name, v]));
  assert.equal(by.Priya.usable_on_your_plan, true);
  assert.equal(by['Narrator Pro'].usable_on_your_plan, false);
  assert.equal(by.Moderated.usable_on_your_plan, false);
});

test('paid users may use paid-only library voices', async () => {
  const res = await listVoices(cfg(), { library: true }, deps(voiceClient({ tier: 'creator' })));
  assert.equal(res.voices.find((v) => v.name === 'Narrator Pro').usable_on_your_plan, true);
});

test('set-voice with an account voice name updates only voice_id and keeps other TTS settings', async () => {
  const client = voiceClient({ tier: 'free' });
  const res = await setVoice(cfg(), 'adam', {}, deps(client));
  assert.equal(res.voice_id, 'v_adam');
  const [, agentId, body] = client.calls.find((c) => c[0] === 'updateAgent');
  assert.equal(agentId, 'agent_1');
  assert.deepEqual(body, { conversation_config: { tts: { voice_id: 'v_adam', model_id: 'eleven_flash_v2', stability: 0.5 } } });
  assert.ok(!client.calls.some((c) => c[0] === 'addSharedVoice'), 'own voices are not re-added');
});

test('set-voice by voice id', async () => {
  const res = await setVoice(cfg(), 'v_rachel', {}, deps(voiceClient()));
  assert.equal(res.name, 'Rachel');
});

test('ambiguous names ask for the voice id', async () => {
  await assert.rejects(setVoice(cfg(), 'ada', {}, deps(voiceClient())), /several voices[\s\S]*v_adam/);
});

test('library voice is added to the account first and the new id is used', async () => {
  const client = voiceClient({ tier: 'starter', used: 3 });
  const res = await setVoice(cfg(), 'Priya', {}, deps(client));
  assert.equal(res.source, 'library');
  assert.equal(res.voice_id, 'added_lib_free');
  assert.deepEqual(client.calls.find((c) => c[0] === 'addSharedVoice'), ['addSharedVoice', 'owner1', 'lib_free', 'Priya']);
  assert.match(res.steps[0], /6 voice slot\(s\) left/);
});

test('free plan: paid-only library voice is refused before anything changes', async () => {
  const client = voiceClient({ tier: 'free' });
  await assert.rejects(setVoice(cfg(), 'lib_paid', { library: true }, deps(client)), /only available on paid ElevenLabs plans/);
  assert.ok(!client.calls.some((c) => c[0] === 'addSharedVoice' || c[0] === 'updateAgent'));
});

test('free plan: free-allowed library voice works', async () => {
  const res = await setVoice(cfg(), 'Priya', {}, deps(voiceClient({ tier: 'free', used: 0, limit: 3 })));
  assert.equal(res.status, 'voice_set');
});

test('full voice slots are reported clearly', async () => {
  const client = voiceClient({ used: 10, limit: 10 });
  await assert.rejects(setVoice(cfg(), 'Priya', {}, deps(client)), /all 10 are used/);
  assert.ok(!client.calls.some((c) => c[0] === 'addSharedVoice'));
});

test('live-moderated voices are refused (agents cannot use them)', async () => {
  await assert.rejects(setVoice(cfg(), 'Moderated', {}, deps(voiceClient())), /live moderation/);
});

test('ElevenLabs "not available for free users" errors become a friendly message', async () => {
  const addError = new ApiError(400, { detail: { message: 'This voice is not available for free users.' } }, 'HTTP 400');
  await assert.rejects(setVoice(cfg(), 'Priya', {}, deps(voiceClient({ tier: 'free', addError }))), /not available on the free plan/);
});

test('"No model found for this voice" on update becomes a friendly message', async () => {
  const updateError = new ApiError(422, { detail: 'No model found for this voice. Please select another voice' }, 'HTTP 422');
  await assert.rejects(setVoice(cfg(), 'Adam', {}, deps(voiceClient({ updateError }))), /does not work with the agent's speech model/);
});

test('--dry-run changes nothing', async () => {
  const client = voiceClient();
  const res = await setVoice(cfg(), 'Priya', { dryRun: true }, deps(client));
  assert.equal(res.status, 'dry_run');
  assert.equal(res.would_add_to_account, true);
  assert.ok(!client.calls.some((c) => c[0] === 'addSharedVoice' || c[0] === 'updateAgent'));
});

test('unknown voice gives guidance', async () => {
  await assert.rejects(setVoice(cfg(), 'Nobody', {}, deps(voiceClient())), /No voice found[\s\S]*voices --library/);
});

test('ambiguous names carry numbered candidates for an interactive pick', async () => {
  const { AmbiguousVoiceError } = await import('../skills/call-me/scripts/lib/voices.mjs');
  await assert.rejects(setVoice(cfg(), 'ada', {}, deps(voiceClient())), (err) => {
    assert.ok(err instanceof AmbiguousVoiceError);
    assert.deepEqual(err.candidates.map((v) => v.voice_id), ['v_adam', 'v_adams_clone']);
    assert.match(err.message, /1\. v_adam/);
    return true;
  });
});

test('a picked candidate is applied without searching again', async () => {
  const client = voiceClient();
  const pick = { source: 'library', voice_id: 'lib_free', public_owner_id: 'owner1', name: 'Priya', free_users_allowed: true };
  const res = await setVoice(cfg(), 'lib_free', { voice: pick }, deps(client));
  assert.equal(res.voice_id, 'added_lib_free');
  assert.ok(!client.calls.some((c) => c[0] === 'searchLibrary'));
});
