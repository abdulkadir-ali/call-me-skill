// Command implementations. All I/O goes through `deps` so tests can inject fakes.
import path from 'node:path';
import { ApiError, createClient } from './api.mjs';
import { MAX_CONTEXT_CHARS, MAX_QUESTION_CHARS, buildAgentPayload, buildOutboundBody, clip } from './agent-template.mjs';
import {
  UsageError,
  maskKey,
  maskNumber,
  missingForCall,
  readJsonFile,
  saveConfig,
  validateChannel,
  validateNumber,
  writePrivateJson,
} from './config.mjs';
import { buildTalkUrl, newRequestId, ntfyHealthy, publishNtfy, randomTopic } from './push.mjs';
import { describeCurrentVoice } from './voices.mjs';
import { buildLanguagePatch } from './agent-template.mjs';
import { LANGUAGES, resolveLanguage } from './locales.mjs';

export const EXIT = { OK: 0, ERROR: 1, NO_ANSWER: 2, PENDING: 3 };

const realDeps = () => ({
  makeClient: createClient,
  notify: publishNtfy,
  checkNtfy: ntfyHealthy,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
});

const withDeps = (deps) => ({ ...realDeps(), ...deps });
const lastCallFile = (cfg) => path.join(path.dirname(cfg.path), 'last-call.json');
const maskTopic = (t) => (t ? `${t.slice(0, 10)}…` : '(not set)');

// ---------------------------------------------------------------- setup
function pickChannels(cfg, opts) {
  if (opts.channel) {
    if (!['push', 'phone', 'both'].includes(opts.channel)) throw new UsageError('--channel must be push, phone or both.');
    return opts.channel;
  }
  const phoneFlags = opts.toNumber || opts.phoneNumberId || opts.twilioSid || opts.twilioNumber;
  const hasPhone = !!cfg.phoneNumberId || phoneFlags;
  const hasPush = !!cfg.ntfyTopic || opts.ntfyTopic;
  if (hasPhone && hasPush) return 'both';
  return hasPhone ? 'phone' : 'push';
}

async function setupPhone(next, opts, client, steps) {
  if (!next.toNumber) throw new UsageError('Phone channel: your mobile number is required: pass --to +<countrycode><number>.');
  validateNumber(next.toNumber);
  if (opts.twilioSid || opts.twilioToken || opts.twilioNumber) {
    if (!(opts.twilioSid && opts.twilioToken && opts.twilioNumber)) {
      throw new UsageError('To import a Twilio number pass all of --twilio-sid, --twilio-token and --twilio-number.');
    }
    validateNumber(opts.twilioNumber);
    const res = await client.importTwilioNumber({
      phoneNumber: opts.twilioNumber,
      label: opts.label || 'call-me',
      sid: opts.twilioSid,
      token: opts.twilioToken,
    });
    next.phoneNumberId = res.phone_number_id;
    steps.push(`Imported Twilio number ${maskNumber(opts.twilioNumber)} into ElevenLabs.`);
    return;
  }
  const numbers = (await client.listPhoneNumbers()) || [];
  const twilio = numbers.filter((n) => !n.provider || n.provider === 'twilio');
  if (next.phoneNumberId) {
    if (!numbers.some((n) => n.phone_number_id === next.phoneNumberId)) {
      throw new UsageError(`Phone number id ${next.phoneNumberId} is not in your ElevenLabs account. Run "list-numbers" to see the ids.`);
    }
  } else if (twilio.length === 1) {
    next.phoneNumberId = twilio[0].phone_number_id;
    steps.push(`Using your imported Twilio number ${maskNumber(twilio[0].phone_number)}.`);
  } else if (twilio.length === 0) {
    throw new UsageError(
      'Phone channel: no Twilio number is imported into ElevenLabs yet. Import one in the ElevenLabs dashboard, or pass ' +
        '--twilio-sid, --twilio-token and --twilio-number. See references/setup.md. (The free push channel needs no number: --channel push.)',
    );
  } else {
    const list = twilio.map((n) => `  ${n.phone_number_id}  ${n.phone_number}  ${n.label || ''}`).join('\n');
    throw new UsageError(`Several Twilio numbers are imported. Pick one with --phone-number-id:\n${list}`);
  }
}

export async function setup(cfg, opts, deps = {}) {
  deps = withDeps(deps);
  const next = { ...cfg };
  for (const [opt, key] of [
    ['apiKey', 'apiKey'], ['toNumber', 'toNumber'], ['phoneNumberId', 'phoneNumberId'], ['agentId', 'agentId'],
    ['ntfyTopic', 'ntfyTopic'], ['ntfyServer', 'ntfyServer'], ['ntfyToken', 'ntfyToken'],
  ]) if (opts[opt]) next[key] = opts[opt];
  if (!next.apiKey) throw new UsageError('An ElevenLabs API key is required: pass --api-key or set ELEVENLABS_API_KEY.');
  const lang = opts.language ? resolveLanguage(opts.language).code : null;

  const channels = pickChannels(cfg, opts);
  const client = deps.makeClient({ apiKey: next.apiKey, apiBase: next.apiBase });
  const steps = [];

  if (channels === 'phone' || channels === 'both') await setupPhone(next, opts, client, steps);
  if (channels === 'push' || channels === 'both') {
    if (!next.ntfyTopic) next.ntfyTopic = randomTopic();
    steps.push(`Push channel: ntfy topic "${next.ntfyTopic}" on ${next.ntfyServer}. Subscribe to it in the ntfy app.`);
  }

  // Agent: reuse a working one, otherwise create it.
  let reuse = false;
  if (next.agentId && !opts.recreateAgent) {
    try {
      const existing = await client.getAgent(next.agentId);
      reuse = true;
      steps.push(`Reusing existing agent ${next.agentId}.`);
      if (lang && lang !== (existing?.conversation_config?.agent?.language || 'en')) {
        await client.updateAgent(next.agentId, buildLanguagePatch(existing, lang));
        steps.push(`Agent now speaks ${LANGUAGES[lang].name}.`);
      }
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) throw err;
      steps.push(`Agent ${next.agentId} no longer exists; creating a new one.`);
    }
  }
  if (!reuse) {
    const res = await client.createAgent(buildAgentPayload({ language: lang || next.language || 'en', voiceId: opts.voiceId }));
    next.agentId = res.agent_id;
    steps.push(`Created voice agent ${next.agentId}.`);
  }

  if (lang) next.language = lang;
  next.channel = validateChannel(opts.defaultChannel || (channels === 'both' ? 'phone' : channels));
  steps.push(`Default channel for "ask": ${next.channel} (override per question with --via push|phone).`);
  saveConfig(cfg.path, next);
  steps.push(`Saved config to ${cfg.path} (readable only by you).`);
  return { config: next, steps, channels };
}

// ---------------------------------------------------------------- show / numbers
export function show(cfg) {
  return {
    config_file: cfg.path,
    default_channel: cfg.channel,
    elevenlabs_api_key: maskKey(cfg.apiKey),
    agent_id: cfg.agentId || '(not set)',
    language: `${cfg.language} (${LANGUAGES[cfg.language]?.name || 'custom'})`,
    push_ntfy_topic: maskTopic(cfg.ntfyTopic),
    push_ntfy_server: cfg.ntfyServer,
    phone_to_number: maskNumber(cfg.toNumber),
    phone_number_id: cfg.phoneNumberId || '(not set)',
    timeout_secs: cfg.timeoutSecs,
    push_ready: missingForCall(cfg, 'push').length === 0,
    phone_ready: missingForCall(cfg, 'phone').length === 0,
  };
}

export async function listNumbers(cfg, deps = {}) {
  deps = withDeps(deps);
  if (!cfg.apiKey) throw new UsageError('ElevenLabs API key not configured. Run setup first.');
  const client = deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });
  return ((await client.listPhoneNumbers()) || []).map((n) => ({
    phone_number_id: n.phone_number_id,
    phone_number: n.phone_number,
    provider: n.provider,
    label: n.label,
    selected: n.phone_number_id === cfg.phoneNumberId,
  }));
}

// ---------------------------------------------------------------- doctor
export async function doctor(cfg, deps = {}) {
  deps = withDeps(deps);
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });
  const wantPhone = cfg.channel === 'phone' || !!cfg.phoneNumberId || !!cfg.toNumber;
  const wantPush = cfg.channel === 'push' || !!cfg.ntfyTopic;

  add('API key configured', !!cfg.apiKey, cfg.apiKey ? maskKey(cfg.apiKey) : 'run setup');
  if (!cfg.apiKey) return { ok: false, checks };
  const client = deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });

  let numbers = null;
  try {
    numbers = (await client.listPhoneNumbers()) || [];
    add('API key accepted by ElevenLabs', true, `${numbers.length} phone number(s) in account`);
  } catch (err) {
    add('API key accepted by ElevenLabs', false, err.message);
  }
  if (cfg.agentId) {
    try {
      const a = await client.getAgent(cfg.agentId);
      add('Voice agent exists', true, a?.name || cfg.agentId);
      const v = await describeCurrentVoice(client, cfg.agentId).catch(() => null);
      if (v) add('Agent voice', true, `${v.name || '(not in My Voices)'} ${v.voice_id}${v.category ? ` [${v.category}]` : ''}`);
    } catch (err) {
      add('Voice agent exists', false, err.message);
    }
  } else {
    add('Voice agent exists', false, 'run setup');
  }
  if (wantPush) {
    add('[push] ntfy topic configured', !!cfg.ntfyTopic, cfg.ntfyTopic ? maskTopic(cfg.ntfyTopic) : 'run setup --channel push');
    const healthy = await deps.checkNtfy(cfg.ntfyServer);
    add('[push] ntfy server reachable', healthy, cfg.ntfyServer);
  }
  if (wantPhone) {
    add('[phone] owner number valid (E.164)', /^\+[1-9]\d{7,14}$/.test(cfg.toNumber || ''), cfg.toNumber ? maskNumber(cfg.toNumber) : 'run setup --channel phone');
    if (numbers) {
      const n = numbers.find((x) => x.phone_number_id === cfg.phoneNumberId);
      add('[phone] Twilio number imported and selected', !!n,
        n ? `${maskNumber(n.phone_number)} (${n.provider || 'twilio'})` : cfg.phoneNumberId ? 'id not found in account' : 'run setup --channel phone');
    }
  }
  return { ok: checks.every((c) => c.ok), checks, default_channel: cfg.channel };
}

// ---------------------------------------------------------------- results
export function formatConversation(conv) {
  const analysis = conv.analysis || {};
  const dc = analysis.data_collection_results || {};
  const value = dc.answer?.value;
  let answer = value === undefined || value === null || String(value).trim() === '' ? null : String(value).trim();
  let answerSource = answer ? 'extracted' : null;
  const callBack = dc.call_back_later?.value === true || dc.call_back_later?.value === 'true';
  const transcript = (conv.transcript || []).filter((t) => t.message).map((t) => ({ role: t.role, message: t.message }));
  // The analysis LLM sometimes leaves `answer` empty even though the owner answered (seen live with a
  // plain yes/no test question). If ElevenLabs judged the call successful and the owner spoke, fall
  // back to the summary and mark it so the caller checks the transcript.
  if (!answer && !callBack && conv.status === 'done' && analysis.call_successful === 'success'
      && transcript.some((t) => t.role === 'user' && t.message.trim()) && analysis.transcript_summary) {
    answer = String(analysis.transcript_summary).trim();
    answerSource = 'summary';
  }
  let status;
  if (conv.status === 'failed') status = 'failed';
  else if (conv.status !== 'done') status = 'pending';
  else if (answer) status = 'answered';
  else status = callBack ? 'call_back_later' : 'no_answer';
  return {
    status,
    answer,
    answer_source: answerSource,
    conversation_id: conv.conversation_id,
    call_status: conv.status,
    call_successful: analysis.call_successful ?? null,
    summary: analysis.transcript_summary ?? null,
    termination_reason: conv.metadata?.termination_reason ?? null,
    duration_secs: conv.metadata?.call_duration_secs ?? null,
    transcript,
  };
}

function clientFor(cfg, deps) {
  return deps.client || deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });
}

/** Poll one conversation until it is done/failed or the deadline passes. */
export async function waitForResult(cfg, conversationId, opts = {}, deps = {}) {
  deps = withDeps(deps);
  const client = clientFor(cfg, deps);
  const pollMs = (opts.pollSecs ?? cfg.pollSecs) * 1000;
  const deadline = opts.deadline ?? deps.now() + (opts.timeoutSecs ?? cfg.timeoutSecs) * 1000;
  let doneWithoutAnalysis = 0;
  let conv;
  for (;;) {
    conv = await client.getConversation(conversationId);
    conv.conversation_id ??= conversationId;
    if (conv.status === 'failed') break;
    // Analysis is filled in shortly after the conversation ends; give it a few polls.
    if (conv.status === 'done' && (conv.analysis || ++doneWithoutAnalysis > 5)) break;
    if (deps.now() + pollMs > deadline) return { ...formatConversation(conv), status: 'pending', timed_out: true };
    await deps.sleep(pollMs);
  }
  return formatConversation(conv);
}

/**
 * Push channel: find the conversation the owner opened from the notification.
 * Matches the request_id dynamic variable; falls back to the first conversation
 * for this agent that started after the notification was sent.
 */
export async function findPushConversation(cfg, { requestId, sentAt }, opts = {}, deps = {}) {
  deps = withDeps(deps);
  const client = clientFor(cfg, deps);
  const pollMs = (opts.pollSecs ?? cfg.pollSecs) * 1000;
  const deadline = opts.deadline ?? deps.now() + (opts.timeoutSecs ?? cfg.timeoutSecs) * 1000;
  const inspected = new Map(); // conversation_id -> request_id seen (or null)
  for (;;) {
    const list = (await client.listConversations({ agentId: cfg.agentId }))?.conversations || [];
    const recent = list
      .filter((c) => (c.start_time_unix_secs || 0) * 1000 >= sentAt - 60_000)
      .sort((a, b) => (a.start_time_unix_secs || 0) - (b.start_time_unix_secs || 0));
    for (const c of recent) {
      if (!inspected.has(c.conversation_id)) {
        const full = await client.getConversation(c.conversation_id);
        inspected.set(c.conversation_id, full?.conversation_initiation_client_data?.dynamic_variables?.request_id ?? null);
      }
      if (inspected.get(c.conversation_id) === requestId) return c.conversation_id;
    }
    // Only if ElevenLabs does not echo dynamic variables back: accept the first new conversation.
    const untagged = recent.find((c) => inspected.get(c.conversation_id) === null);
    if (untagged && [...inspected.values()].every((v) => v === null)) return untagged.conversation_id;
    if (deps.now() + pollMs > deadline) return null;
    await deps.sleep(pollMs);
  }
}

async function waitForPush(cfg, pending, opts, deps) {
  const deadline = deps.now() + (opts.timeoutSecs ?? cfg.timeoutSecs) * 1000;
  const id = await findPushConversation(cfg, pending, { ...opts, deadline }, deps);
  if (!id) {
    return {
      status: 'pending',
      timed_out: true,
      channel: 'push',
      answer: null,
      conversation_id: null,
      error: 'The owner has not opened the notification yet.',
    };
  }
  rememberLast(cfg, { ...pending, conversation_id: id }, deps);
  return { channel: 'push', ...(await waitForResult(cfg, id, { ...opts, deadline }, deps)) };
}

function rememberLast(cfg, data, deps) {
  try {
    writePrivateJson(lastCallFile(cfg), { ...data, saved_at: new Date(deps.now()).toISOString() });
  } catch {
    /* convenience only */
  }
}

// ---------------------------------------------------------------- ask
export async function ask(cfg, question, opts = {}, deps = {}) {
  deps = withDeps(deps);
  if (!question || !question.trim()) throw new UsageError('Give the question to ask, e.g. ask "Use Postgres or SQLite?"');
  const channel = validateChannel(opts.via || cfg.channel);
  const missing = missingForCall(cfg, channel);
  if (missing.length) {
    throw new UsageError(
      `call-me is not configured for the ${channel} channel (missing: ${missing.join(', ')}). The owner must run setup; see references/setup.md.`,
    );
  }
  return channel === 'push' ? askPush(cfg, question, opts, deps) : askPhone(cfg, question, opts, deps);
}

async function askPhone(cfg, question, opts, deps) {
  validateNumber(cfg.toNumber);
  const body = buildOutboundBody(cfg, question, opts.context);
  if (opts.dryRun) return { status: 'dry_run', channel: 'phone', request: { ...body, to_number: maskNumber(body.to_number) } };

  const client = deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });
  const res = await client.outboundCall(body);
  if (!res || res.success === false || !res.conversation_id) {
    return { status: 'failed', channel: 'phone', answer: null, conversation_id: res?.conversation_id ?? null, error: res?.message || 'ElevenLabs did not start the call.' };
  }
  rememberLast(cfg, { channel: 'phone', conversation_id: res.conversation_id, call_sid: res.callSid ?? null }, deps);
  deps.onStarted?.(`calling the owner now (conversation ${res.conversation_id})…`);
  if (opts.noWait) return { status: 'pending', channel: 'phone', answer: null, conversation_id: res.conversation_id };
  return { channel: 'phone', ...(await waitForResult(cfg, res.conversation_id, opts, { ...deps, client })) };
}

async function askPush(cfg, question, opts, deps) {
  const requestId = newRequestId();
  const q = clip(question, MAX_QUESTION_CHARS);
  const talkUrl = buildTalkUrl(cfg.agentId, { question: q, context: clip(opts.context, MAX_CONTEXT_CHARS), request_id: requestId });
  if (opts.dryRun) return { status: 'dry_run', channel: 'push', request: { ntfy_topic: maskTopic(cfg.ntfyTopic), talk_url: talkUrl } };

  const sentAt = deps.now();
  await deps.notify({
    server: cfg.ntfyServer,
    topic: cfg.ntfyTopic,
    token: cfg.ntfyToken,
    title: 'call-me: your coding agent needs you',
    message: `${q}\n\nTap to answer by voice.`,
    click: talkUrl,
  });
  const pending = { channel: 'push', request_id: requestId, sentAt };
  rememberLast(cfg, pending, deps);
  deps.onStarted?.('sent a push notification; waiting for the owner to tap it and answer…');
  if (opts.noWait) return { status: 'pending', channel: 'push', answer: null, conversation_id: null, request_id: requestId };
  const client = deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });
  return waitForPush(cfg, { requestId, sentAt }, opts, { ...deps, client });
}

// ---------------------------------------------------------------- result
export async function result(cfg, conversationId, opts = {}, deps = {}) {
  deps = withDeps(deps);
  if (!cfg.apiKey) throw new UsageError('ElevenLabs API key not configured. Run setup first.');
  const waitOpts = { timeoutSecs: opts.waitSecs ?? 0, pollSecs: opts.pollSecs };
  if (conversationId && !opts.last) return waitForResult(cfg, conversationId, waitOpts, deps);
  const last = readJsonFile(lastCallFile(cfg));
  if (last.conversation_id) return { channel: last.channel, ...(await waitForResult(cfg, last.conversation_id, waitOpts, deps)) };
  if (last.request_id) {
    return waitForPush(cfg, { requestId: last.request_id, sentAt: last.sentAt }, waitOpts, deps);
  }
  throw new UsageError('No previous call found. Pass a conversation id.');
}

// ---------------------------------------------------------------- language
export function listLanguages(cfg) {
  return Object.entries(LANGUAGES).map(([code, l]) => ({
    code,
    name: l.name,
    fixed_greeting: !!l.greeting,
    current: code === cfg.language,
  }));
}

export async function setLanguage(cfg, input, deps = {}) {
  deps = withDeps(deps);
  if (!cfg.apiKey || !cfg.agentId) throw new UsageError('Run setup first (needs an API key and an agent).');
  const lang = resolveLanguage(input);
  const client = deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });
  const agent = await client.getAgent(cfg.agentId);
  const patch = buildLanguagePatch(agent, lang.code);
  try {
    await client.updateAgent(cfg.agentId, patch);
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) {
      throw new UsageError(`ElevenLabs rejected ${lang.name} for this agent: ${err.message}`);
    }
    throw err;
  }
  // Update only the language in the file (never copy env-provided secrets into it).
  writePrivateJson(cfg.path, { ...readJsonFile(cfg.path), language: lang.code });
  const steps = [`The call-me agent now speaks ${lang.name} (${lang.code}).`];
  const oldModel = agent?.conversation_config?.tts?.model_id;
  const newModel = patch.conversation_config.tts?.model_id;
  if (newModel && newModel !== oldModel) steps.push(`Switched the speech model from ${oldModel} to the multilingual ${newModel}.`);
  if (!lang.greeting) steps.push(`No built-in ${lang.name} greeting: the agent opens with the question itself.`);

  // Warn if the current voice is not known to speak this language.
  const voiceId = agent?.conversation_config?.tts?.voice_id;
  if (voiceId && lang.code !== 'en') {
    const res = await client.searchVoices?.({ voiceIds: [voiceId], pageSize: 5 }).catch(() => null);
    const v = res?.voices?.find((x) => x.voice_id === voiceId);
    const speaks = (v?.verified_languages || []).some((l) => (l.language || '').toLowerCase() === lang.code);
    if (v && !speaks) {
      steps.push(
        `Note: the current voice "${v.name}" is not verified for ${lang.name}. For a natural accent, pick one with: voices --library --language ${lang.code}`,
      );
    }
  }
  return { status: 'language_set', language: lang.code, name: lang.name, steps };
}

// ---------------------------------------------------------------- test-push
export async function testPush(cfg, deps = {}) {
  deps = withDeps(deps);
  if (!cfg.ntfyTopic) throw new UsageError('No ntfy topic configured. Run: setup --channel push');
  await deps.notify({
    server: cfg.ntfyServer,
    topic: cfg.ntfyTopic,
    token: cfg.ntfyToken,
    title: 'call-me test',
    message: 'If you can see this, push notifications work. Tapping it opens the voice agent.',
    click: cfg.agentId ? buildTalkUrl(cfg.agentId, { question: 'This is a test. Say yes if you can hear me.', request_id: 'test' }) : undefined,
  });
  return { status: 'sent', topic: maskTopic(cfg.ntfyTopic), server: cfg.ntfyServer };
}

// ---------------------------------------------------------------- simulate (no call, no push)
export async function simulate(cfg, question, opts = {}, deps = {}) {
  deps = withDeps(deps);
  if (!cfg.apiKey || !cfg.agentId) throw new UsageError('Run setup first (needs API key and agent id).');
  const client = deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });
  const persona =
    opts.persona ||
    `You are a busy software developer answering a phone call. When asked a question, answer it decisively: "${
      opts.reply || 'Go with the first option.'
    }". Confirm when the caller reads your answer back.`;
  const payload = {
    simulation_specification: {
      simulated_user_config: { first_message: '', language: 'en', prompt: { prompt: persona } },
      dynamic_variables: { question, context: opts.context || '', request_id: 'simulation' },
    },
    new_turns_limit: 12,
  };
  try {
    const res = await client.simulateConversation(cfg.agentId, payload);
    return formatConversation({ status: 'done', conversation_id: '(simulation)', transcript: res.simulated_conversation, analysis: res.analysis });
  } catch (err) {
    if (err instanceof ApiError && [404, 405, 410].includes(err.status)) {
      return {
        status: 'unsupported',
        answer: null,
        error: 'ElevenLabs has removed the simulate-conversation endpoint (it was deprecated for 31 Oct 2026). Use "doctor" plus a live test instead.',
      };
    }
    throw err;
  }
}

export function exitCodeFor(res) {
  switch (res.status) {
    case 'answered':
    case 'dry_run':
    case 'sent':
      return EXIT.OK;
    case 'pending':
      return EXIT.PENDING;
    default:
      return EXIT.NO_ANSWER;
  }
}
