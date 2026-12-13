import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ApiError } from '../skills/call-me/scripts/lib/api.mjs';
import { ask, doctor, exitCodeFor, result, setup, simulate } from '../skills/call-me/scripts/lib/commands.mjs';
import { baseConfig, doneConversation, fakeClient, fakeTime, tempDir } from './helpers.mjs';

const depsFor = (client, extra = {}) => ({
  makeClient: () => client,
  checkNtfy: async () => true,
  notify: async () => ({}),
  ...fakeTime(),
  ...extra,
});

// ------------------------------------------------------------------ setup
test('setup picks the single Twilio number, creates the agent and saves config', async () => {
  const dir = tempDir();
  const cfg = baseConfig(dir, { apiKey: '', toNumber: '', agentId: '', phoneNumberId: '' });
  const client = fakeClient();
  const { config, steps } = await setup(cfg, { apiKey: 'sk_new', toNumber: '+919876543210' }, depsFor(client));
  assert.equal(config.phoneNumberId, 'phnum_1');
  assert.equal(config.agentId, 'agent_new');
  const saved = JSON.parse(fs.readFileSync(cfg.path, 'utf8'));
  assert.equal(saved.elevenlabsApiKey, 'sk_new');
  assert.equal(saved.agentId, 'agent_new');
  assert.ok(steps.some((s) => s.includes('Created voice agent')));

  const created = client.calls.find((c) => c[0] === 'createAgent')[1];
  assert.match(created.conversation_config.agent.first_message, /\{\{question\}\}/);
  assert.match(created.conversation_config.agent.prompt.prompt, /\{\{context\}\}/);
  assert.equal(created.platform_settings.data_collection.answer.type, 'string');
  assert.ok(created.conversation_config.agent.prompt.built_in_tools.end_call);
});

test('setup reuses an existing agent', async () => {
  const cfg = baseConfig(tempDir());
  const client = fakeClient();
  await setup(cfg, {}, depsFor(client));
  assert.ok(!client.calls.some((c) => c[0] === 'createAgent'));
});

test('setup recreates the agent if the saved one was deleted', async () => {
  const cfg = baseConfig(tempDir());
  const client = fakeClient({ getAgent: () => { throw new ApiError(404, null, 'gone'); } });
  const { config } = await setup(cfg, {}, depsFor(client));
  assert.equal(config.agentId, 'agent_new');
});

test('setup imports a Twilio number when credentials are given', async () => {
  const cfg = baseConfig(tempDir(), { phoneNumberId: '' });
  const client = fakeClient();
  const { config } = await setup(
    cfg,
    { twilioSid: 'SKabc', twilioToken: 'tok', twilioNumber: '+15551234567' },
    depsFor(client),
  );
  assert.equal(config.phoneNumberId, 'phnum_imported');
  assert.deepEqual(client.calls.find((c) => c[0] === 'importTwilioNumber')[1], {
    phoneNumber: '+15551234567', label: 'call-me', sid: 'SKabc', token: 'tok',
  });
});

test('setup explains what to do when no number is imported', async () => {
  const cfg = baseConfig(tempDir(), { phoneNumberId: '' });
  await assert.rejects(setup(cfg, { channel: 'phone' }, depsFor(fakeClient({ numbers: [] }))), /no Twilio number is imported/);
});

test('setup asks to choose when several numbers exist', async () => {
  const cfg = baseConfig(tempDir(), { phoneNumberId: '' });
  const numbers = [
    { phone_number_id: 'p1', phone_number: '+15550000001', provider: 'twilio' },
    { phone_number_id: 'p2', phone_number: '+15550000002', provider: 'twilio' },
  ];
  await assert.rejects(setup(cfg, { channel: 'phone' }, depsFor(fakeClient({ numbers }))), /--phone-number-id[\s\S]*p1[\s\S]*p2/);
});

test('setup rejects a badly formatted mobile number', async () => {
  const cfg = baseConfig(tempDir());
  await assert.rejects(setup(cfg, { toNumber: '09876543210' }, depsFor(fakeClient())), /E\.164/);
});

// ------------------------------------------------------------------ ask
test('ask places the call with the question as dynamic variables and returns the answer', async () => {
  const cfg = baseConfig(tempDir());
  const client = fakeClient({
    conversations: [
      { status: 'initiated' },
      { status: 'in-progress' },
      { status: 'processing' },
      doneConversation('Use Postgres'),
    ],
  });
  const res = await ask(cfg, 'Postgres or SQLite?', { context: 'Setting up the DB layer' }, depsFor(client));
  assert.equal(res.status, 'answered');
  assert.equal(res.answer, 'Use Postgres');
  assert.equal(exitCodeFor(res), 0);
  assert.deepEqual(res.transcript.map((t) => t.role), ['agent', 'user']);

  const body = client.calls.find((c) => c[0] === 'outboundCall')[1];
  assert.deepEqual(body, {
    agent_id: 'agent_1',
    agent_phone_number_id: 'phnum_1',
    to_number: '+919876543210',
    conversation_initiation_client_data: {
      dynamic_variables: { question: 'Postgres or SQLite?', context: 'Setting up the DB layer' },
    },
  });
  const last = JSON.parse(fs.readFileSync(path.join(path.dirname(cfg.path), 'last-call.json'), 'utf8'));
  assert.equal(last.conversation_id, 'conv_1');
});

test('ask waits for analysis after status done', async () => {
  const cfg = baseConfig(tempDir());
  const noAnalysis = { ...doneConversation('Yes'), analysis: null };
  const client = fakeClient({ conversations: [noAnalysis, noAnalysis, doneConversation('Yes')] });
  const res = await ask(cfg, 'Ok?', {}, depsFor(client));
  assert.equal(res.answer, 'Yes');
});

test('ask reports no_answer when the owner gave no answer', async () => {
  const cfg = baseConfig(tempDir());
  const res = await ask(cfg, 'Ok?', {}, depsFor(fakeClient({ conversations: [doneConversation(null)] })));
  assert.equal(res.status, 'no_answer');
  assert.equal(exitCodeFor(res), 2);
});

test('successful call with an empty answer field falls back to the summary', async () => {
  // Seen live: the owner answered "Yes", call_successful was "success", but data collection left answer null.
  const cfg = baseConfig(tempDir());
  const conv = doneConversation(null);
  conv.transcript[1].message = 'Yes.';
  conv.analysis.call_successful = 'success';
  conv.analysis.transcript_summary = 'The owner confirmed they can hear clearly.';
  const res = await ask(cfg, 'Can you hear me?', {}, depsFor(fakeClient({ conversations: [conv] })));
  assert.equal(res.status, 'answered');
  assert.equal(res.answer, 'The owner confirmed they can hear clearly.');
  assert.equal(res.answer_source, 'summary');
  assert.equal(exitCodeFor(res), 0);
});

test('extracted answers are marked as extracted', async () => {
  const cfg = baseConfig(tempDir());
  const res = await ask(cfg, 'Ok?', {}, depsFor(fakeClient({ conversations: [doneConversation('Yes')] })));
  assert.equal(res.answer_source, 'extracted');
});

test('summary fallback is not used when the owner asked for a call back', async () => {
  const cfg = baseConfig(tempDir());
  const conv = doneConversation(null, { call_back_later: { value: true } });
  conv.analysis.call_successful = 'success';
  const res = await ask(cfg, 'Ok?', {}, depsFor(fakeClient({ conversations: [conv] })));
  assert.equal(res.status, 'call_back_later');
});

test('ask reports call_back_later', async () => {
  const cfg = baseConfig(tempDir());
  const conv = doneConversation(null, { call_back_later: { value: true } });
  const res = await ask(cfg, 'Ok?', {}, depsFor(fakeClient({ conversations: [conv] })));
  assert.equal(res.status, 'call_back_later');
});

test('ask reports failed calls', async () => {
  const cfg = baseConfig(tempDir());
  const res = await ask(cfg, 'Ok?', {}, depsFor(fakeClient({ conversations: [{ status: 'failed' }] })));
  assert.equal(res.status, 'failed');
  assert.equal(exitCodeFor(res), 2);
});

test('ask returns failed when ElevenLabs does not start the call', async () => {
  const cfg = baseConfig(tempDir());
  const client = fakeClient({ outbound: { success: false, message: 'Number not verified', conversation_id: null } });
  const res = await ask(cfg, 'Ok?', {}, depsFor(client));
  assert.equal(res.status, 'failed');
  assert.equal(res.error, 'Number not verified');
});

test('ask times out as pending (exit 3) instead of hanging', async () => {
  const cfg = baseConfig(tempDir(), { timeoutSecs: 10, pollSecs: 3 });
  const client = fakeClient({ conversations: [{ status: 'in-progress' }] });
  const res = await ask(cfg, 'Ok?', {}, depsFor(client));
  assert.equal(res.status, 'pending');
  assert.equal(res.timed_out, true);
  assert.equal(exitCodeFor(res), 3);
  assert.ok(client.calls.filter((c) => c[0] === 'getConversation').length <= 5);
});

test('ask --no-wait returns right after the call starts', async () => {
  const cfg = baseConfig(tempDir());
  const client = fakeClient();
  const res = await ask(cfg, 'Ok?', { noWait: true }, depsFor(client));
  assert.equal(res.status, 'pending');
  assert.equal(res.conversation_id, 'conv_1');
  assert.ok(!client.calls.some((c) => c[0] === 'getConversation'));
});

test('ask --dry-run does not call ElevenLabs and masks the number', async () => {
  const cfg = baseConfig(tempDir());
  const client = fakeClient();
  const res = await ask(cfg, 'Ok?', { dryRun: true }, depsFor(client));
  assert.equal(res.status, 'dry_run');
  assert.equal(client.calls.length, 0);
  assert.doesNotMatch(JSON.stringify(res), /9876543210/);
});

test('ask refuses to run without configuration', async () => {
  const cfg = baseConfig(tempDir(), { apiKey: '', agentId: '' });
  await assert.rejects(ask(cfg, 'Ok?', {}, depsFor(fakeClient())), /not configured.*API key.*agent id/);
});

test('ask clips very long questions and context', async () => {
  const cfg = baseConfig(tempDir());
  const client = fakeClient({ conversations: [doneConversation('ok')] });
  await ask(cfg, 'q'.repeat(2000), { context: 'c'.repeat(5000) }, depsFor(client));
  const vars = client.calls.find((c) => c[0] === 'outboundCall')[1].conversation_initiation_client_data.dynamic_variables;
  assert.ok(vars.question.length <= 500);
  assert.ok(vars.context.length <= 800);
});

// ------------------------------------------------------------------ result
test('result --last reads the remembered conversation id', async () => {
  const cfg = baseConfig(tempDir());
  const client = fakeClient({ conversations: [doneConversation('Ship it')] });
  await ask(cfg, 'Ship?', { noWait: true }, depsFor(client));
  const res = await result(cfg, undefined, { last: true }, depsFor(client));
  assert.equal(res.answer, 'Ship it');
  assert.equal(client.calls.at(-1)[1], 'conv_1');
});

test('result without a previous call explains itself', async () => {
  const cfg = baseConfig(tempDir());
  await assert.rejects(result(cfg, undefined, { last: true }, depsFor(fakeClient())), /No previous call/);
});

// ------------------------------------------------------------------ doctor / simulate
test('doctor passes with a healthy config', async () => {
  const res = await doctor(baseConfig(tempDir()), depsFor(fakeClient()));
  assert.equal(res.ok, true, JSON.stringify(res.checks));
});

test('doctor flags an unknown phone number id', async () => {
  const res = await doctor(baseConfig(tempDir(), { phoneNumberId: 'nope' }), depsFor(fakeClient()));
  assert.equal(res.ok, false);
  assert.equal(res.checks.find((c) => c.name.includes('Twilio')).ok, false);
});

test('simulate maps the simulated conversation to a result', async () => {
  const client = fakeClient({
    simulate: () => ({
      simulated_conversation: doneConversation('Use SQLite').transcript,
      analysis: doneConversation('Use SQLite').analysis,
    }),
  });
  const res = await simulate(baseConfig(tempDir()), 'Postgres or SQLite?', { reply: 'SQLite' }, depsFor(client));
  assert.equal(res.status, 'answered');
  assert.equal(res.answer, 'Use SQLite');
  const payload = client.calls[0][2];
  assert.equal(payload.simulation_specification.dynamic_variables.question, 'Postgres or SQLite?');
});

test('simulate degrades gracefully if the endpoint was removed', async () => {
  const client = fakeClient({ simulate: () => { throw new ApiError(404, null, 'not found'); } });
  const res = await simulate(baseConfig(tempDir()), 'Q?', {}, depsFor(client));
  assert.equal(res.status, 'unsupported');
});

// ------------------------------------------------------------------ push channel
import { buildTalkUrl } from '../skills/call-me/scripts/lib/push.mjs';
import { testPush } from '../skills/call-me/scripts/lib/commands.mjs';

const pushCfg = (dir, over = {}) => baseConfig(dir, { channel: 'push', toNumber: '', phoneNumberId: '', ...over });

test('setup --channel push needs no phone number and generates a private topic', async () => {
  const cfg = pushCfg(tempDir(), { agentId: '', ntfyTopic: '' });
  const client = fakeClient({ numbers: [] });
  const { config, channels } = await setup(cfg, { channel: 'push' }, depsFor(client));
  assert.equal(channels, 'push');
  assert.equal(config.channel, 'push');
  assert.match(config.ntfyTopic, /^call-me-[a-z0-9]{12,}$/);
  assert.ok(!client.calls.some((c) => c[0] === 'listPhoneNumbers'));
  assert.equal(JSON.parse(fs.readFileSync(cfg.path, 'utf8')).ntfyTopic, config.ntfyTopic);
});

test('setup --channel both configures both and defaults to phone', async () => {
  const cfg = baseConfig(tempDir(), { ntfyTopic: '', channel: 'push' });
  const { config } = await setup(cfg, { channel: 'both' }, depsFor(fakeClient()));
  assert.equal(config.channel, 'phone');
  assert.ok(config.ntfyTopic && config.phoneNumberId);
  const again = await setup(cfg, { channel: 'both', defaultChannel: 'push' }, depsFor(fakeClient()));
  assert.equal(again.config.channel, 'push');
});

test('talk-to URL carries the question as var_ parameters', () => {
  const url = new URL(buildTalkUrl('agent_1', { question: 'Postgres or SQLite?', context: '', request_id: 'abc' }));
  assert.equal(url.origin + url.pathname, 'https://elevenlabs.io/app/talk-to');
  assert.equal(url.searchParams.get('agent_id'), 'agent_1');
  assert.equal(url.searchParams.get('var_question'), 'Postgres or SQLite?');
  assert.equal(url.searchParams.get('var_request_id'), 'abc');
  assert.equal(url.searchParams.has('var_context'), false, 'empty values are omitted');
});

function pushScenario({ echoVars = true } = {}) {
  const sent = [];
  const t = fakeTime();
  const start = Math.floor(t.now() / 1000);
  let rid;
  const client = fakeClient({
    lists: [
      { conversations: [] },
      { conversations: [{ conversation_id: 'old', start_time_unix_secs: start - 3600 }] },
      {
        conversations: [
          { conversation_id: 'other', start_time_unix_secs: start + 1 },
          { conversation_id: 'mine', start_time_unix_secs: start + 2 },
        ],
      },
    ],
    byId: {
      other: () => ({ status: 'done', conversation_initiation_client_data: { dynamic_variables: echoVars ? { request_id: 'someone-else' } : {} } }),
      mine: () => ({
        ...doneConversation('Use SQLite'),
        conversation_id: 'mine',
        conversation_initiation_client_data: { dynamic_variables: echoVars ? { request_id: rid } : {} },
      }),
    },
  });
  const deps = depsFor(client, {
    ...t,
    notify: async (n) => {
      sent.push(n);
      rid = new URL(n.click).searchParams.get('var_request_id');
      return {};
    },
  });
  return { client, deps, sent };
}

test('ask via push sends a notification and returns the answer from the matching conversation', async () => {
  const cfg = pushCfg(tempDir());
  const { deps, sent, client } = pushScenario();
  const res = await ask(cfg, 'Postgres or SQLite?', { context: 'local cache' }, deps);
  assert.equal(res.status, 'answered');
  assert.equal(res.channel, 'push');
  assert.equal(res.answer, 'Use SQLite');
  assert.equal(res.conversation_id, 'mine');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].topic, 'call-me-testtopic123');
  assert.equal(sent[0].server, 'https://ntfy.example');
  assert.match(sent[0].message, /Postgres or SQLite\?/);
  assert.equal(new URL(sent[0].click).searchParams.get('var_context'), 'local cache');
  assert.ok(!client.calls.some((c) => c[0] === 'outboundCall'), 'push never places a phone call');
});

test('push falls back to the first new conversation if ElevenLabs does not echo variables', async () => {
  const { deps } = pushScenario({ echoVars: false });
  const res = await ask(pushCfg(tempDir()), 'Q?', {}, deps);
  assert.equal(res.conversation_id, 'other');
});

test('push times out as pending when the notification is never opened', async () => {
  const cfg = pushCfg(tempDir(), { timeoutSecs: 10, pollSecs: 3 });
  const res = await ask(cfg, 'Q?', {}, depsFor(fakeClient()));
  assert.equal(res.status, 'pending');
  assert.equal(exitCodeFor(res), 3);
});

test('result --last resumes a push request that was not answered yet', async () => {
  const cfg = pushCfg(tempDir());
  const { deps } = pushScenario();
  const first = await ask(cfg, 'Q?', { noWait: true }, deps);
  assert.equal(first.status, 'pending');
  const res = await result(cfg, undefined, { last: true, waitSecs: 30 }, deps);
  assert.equal(res.answer, 'Use SQLite');
});

test('--via overrides the default channel', async () => {
  const cfg = pushCfg(tempDir(), { toNumber: '+919876543210', phoneNumberId: 'phnum_1' });
  const client = fakeClient({ conversations: [doneConversation('ok')] });
  const res = await ask(cfg, 'Q?', { via: 'phone' }, depsFor(client));
  assert.equal(res.channel, 'phone');
  assert.ok(client.calls.some((c) => c[0] === 'outboundCall'));
  await assert.rejects(ask(cfg, 'Q?', { via: 'fax' }, depsFor(client)), /Unknown channel/);
});

test('push dry-run shows the talk-to link without notifying', async () => {
  let notified = false;
  const res = await ask(pushCfg(tempDir()), 'Q?', { dryRun: true }, depsFor(fakeClient(), { notify: async () => { notified = true; } }));
  assert.equal(res.status, 'dry_run');
  assert.match(res.request.talk_url, /talk-to\?agent_id=agent_1/);
  assert.equal(notified, false);
});

test('phone channel is reported as not configured when only push is set up', async () => {
  await assert.rejects(ask(pushCfg(tempDir()), 'Q?', { via: 'phone' }, depsFor(fakeClient())), /not configured for the phone channel/);
});

test('test-push sends a notification', async () => {
  const sent = [];
  const res = await testPush(pushCfg(tempDir()), { notify: async (n) => sent.push(n) });
  assert.equal(res.status, 'sent');
  assert.equal(sent[0].title, 'call-me test');
});
