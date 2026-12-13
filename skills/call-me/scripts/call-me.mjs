#!/usr/bin/env node
// call-me: phone the project owner through an ElevenLabs voice agent (Twilio) and return their answer.
import { parseArgs } from 'node:util';
import { UsageError, loadConfig } from './lib/config.mjs';
import { AmbiguousVoiceError, listVoices, setVoice } from './lib/voices.mjs';
import { EXIT, ask, doctor, exitCodeFor, listLanguages, listNumbers, result, setLanguage, setup, show, simulate, testPush } from './lib/commands.mjs';
import { createInterface } from 'node:readline/promises';

const HELP = `call-me: ask the project owner a question by voice through an ElevenLabs agent.

Channels:
  push   (free) ntfy push notification -> owner taps it -> talks to the voice agent in the browser
  phone  real phone call through a Twilio number imported into ElevenLabs (paid Twilio account)

Usage:
  call-me ask "<question>" [--via push|phone] [--context "<background>"] [--timeout <secs>]
                           [--no-wait] [--dry-run] [--json]
  call-me result [<conversation_id> | --last] [--wait <secs>] [--json]
  call-me setup --channel push|phone|both [--api-key <key>] [--default-channel push|phone]
      push:  [--ntfy-topic <topic>] [--ntfy-server <url>] [--ntfy-token <token>]
      phone: --to <+E164 mobile> [--phone-number-id <id>]
             [--twilio-sid <SID> --twilio-token <token> --twilio-number <+E164>]
      agent: [--agent-id <id>] [--recreate-agent] [--language <code|name>] [--voice <name or id>]
  call-me voices [--country IN|India] [--language hi] [--library] [--search <text>]
                 [--gender female|male] [--limit n] [--choose] [--json]
                                   List voices: your account's (default) or the public Voice Library.
                                   --country filters by accent/locale; --choose picks one interactively
  call-me languages                List the languages the agent can speak
  call-me set-language <code|name> Make the agent speak another language (e.g. hi, Hindi, es)
  call-me set-voice "<name or voice id>" [--library] [--dry-run]
                                   Change the agent's voice (adds a library voice to your account first)
  call-me test-push                Send a test push notification (free)
  call-me doctor [--json]          Check the config against ElevenLabs and ntfy (no call, no cost)
  call-me show [--json]            Show the effective config (secrets masked)
  call-me list-numbers [--json]    List phone numbers imported into ElevenLabs
  call-me simulate "<question>" [--reply "<what the fake owner says>"]   Text-only test, no call

Config: ~/.config/call-me/config.json (or $CALL_ME_CONFIG). Environment variables override it:
  ELEVENLABS_API_KEY / CALL_ME_ELEVENLABS_API_KEY, CALL_ME_AGENT_ID, CALL_ME_CHANNEL,
  CALL_ME_NTFY_TOPIC, CALL_ME_NTFY_SERVER, CALL_ME_NTFY_TOKEN,
  CALL_ME_TO_NUMBER, CALL_ME_PHONE_NUMBER_ID, CALL_ME_TIMEOUT_SECS

Exit codes: 0 answered · 1 error/not configured · 2 no answer/failed · 3 still in progress`;

const OPTIONS = {
  context: { type: 'string' },
  via: { type: 'string' },
  channel: { type: 'string' },
  'default-channel': { type: 'string' },
  'ntfy-topic': { type: 'string' },
  'ntfy-server': { type: 'string' },
  'ntfy-token': { type: 'string' },
  timeout: { type: 'string' },
  wait: { type: 'string' },
  'no-wait': { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  json: { type: 'boolean' },
  last: { type: 'boolean' },
  'api-key': { type: 'string' },
  to: { type: 'string' },
  'phone-number-id': { type: 'string' },
  'agent-id': { type: 'string' },
  'recreate-agent': { type: 'boolean' },
  'twilio-sid': { type: 'string' },
  'twilio-token': { type: 'string' },
  'twilio-number': { type: 'string' },
  label: { type: 'string' },
  language: { type: 'string' },
  'voice-id': { type: 'string' },
  reply: { type: 'string' },
  voice: { type: 'string' },
  library: { type: 'boolean' },
  search: { type: 'string' },
  gender: { type: 'string' },
  limit: { type: 'string' },
  country: { type: 'string' },
  choose: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

function num(v, name) {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new UsageError(`--${name} must be a number of seconds.`);
  return n;
}

function printCallResult(res, json) {
  if (json) return console.log(JSON.stringify(res, null, 2));
  const lines = ['CALL-ME RESULT', `status: ${res.status}`];
  if (res.channel) lines.push(`channel: ${res.channel}`);
  if (res.answer) lines.push(`answer: ${res.answer}`);
  if (res.conversation_id) lines.push(`conversation_id: ${res.conversation_id}`);
  if (res.summary) lines.push(`summary: ${res.summary}`);
  if (res.termination_reason) lines.push(`ended: ${res.termination_reason}`);
  if (res.error) lines.push(`error: ${res.error}`);
  if (res.request) lines.push('request (not sent):', JSON.stringify(res.request, null, 2));
  if (res.transcript?.length) {
    lines.push('transcript:');
    for (const t of res.transcript) lines.push(`  ${t.role}: ${t.message}`);
  }
  const next = {
    pending: 'next: no final answer yet (call still running, or notification not opened). Check again with: call-me result --last --wait 120',
    no_answer: 'next: no answer was given. Tell the user; do not call again unless they ask.',
    call_back_later: 'next: the owner asked to be called later. Pause and tell the user.',
    failed: 'next: the call failed. Tell the user; run "call-me doctor" to diagnose.',
  }[res.status];
  if (next) lines.push(next);
  if (res.status === 'answered' && res.answer_source === 'summary') {
    lines.push('note: the answer field was not extracted; "answer" is the call summary. Read the transcript for the exact words.');
  }
  console.log(lines.join('\n'));
}

function printObject(obj, json) {
  if (json) return console.log(JSON.stringify(obj, null, 2));
  for (const [k, v] of Object.entries(obj)) console.log(`${k}: ${Array.isArray(v) ? v.join(', ') || '(none)' : v}`);
}

async function main(argv) {
  const { values: o, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const [cmd, ...rest] = positionals;
  if (o.help || !cmd || cmd === 'help') {
    console.log(HELP);
    return EXIT.OK;
  }
  const cfg = loadConfig();
  switch (cmd) {
    case 'ask': {
      const res = await ask(
        cfg,
        rest.join(' '),
        { via: o.via, context: o.context, timeoutSecs: num(o.timeout, 'timeout'), noWait: o['no-wait'], dryRun: o['dry-run'] },
        { onStarted: (msg) => console.error(`call-me: ${msg}`) },
      );
      printCallResult(res, o.json);
      return exitCodeFor(res);
    }
    case 'result': {
      const res = await result(cfg, rest[0], { last: o.last, waitSecs: num(o.wait, 'wait') });
      printCallResult(res, o.json);
      return exitCodeFor(res);
    }
    case 'setup': {
      const { steps, config, channels } = await setup(cfg, {
        channel: o.channel,
        defaultChannel: o['default-channel'],
        ntfyTopic: o['ntfy-topic'],
        ntfyServer: o['ntfy-server'],
        ntfyToken: o['ntfy-token'],
        apiKey: o['api-key'],
        toNumber: o.to,
        phoneNumberId: o['phone-number-id'],
        agentId: o['agent-id'],
        recreateAgent: o['recreate-agent'],
        twilioSid: o['twilio-sid'],
        twilioToken: o['twilio-token'],
        twilioNumber: o['twilio-number'],
        label: o.label,
        language: o.language,
        voiceId: o['voice-id'],
      });
      for (const s of steps) console.log(`✓ ${s}`);
      if (o.voice) {
        const v = await setVoice(loadConfig(), o.voice, { library: o.library });
        for (const line of v.steps) console.log(`✓ ${line}`);
      }
      if (channels !== 'phone') {
        console.log(`\nPush: install the ntfy app on your phone and subscribe to topic\n  ${config.ntfyTopic}\n` +
          `on server ${config.ntfyServer}. Then run "call-me test-push".`);
      }
      console.log('\nNext: "call-me doctor", then a live test: call-me ask "This is a test. Say yes to confirm."');
      return EXIT.OK;
    }
    case 'voices': {
      const res = await listVoices(cfg, {
        library: o.library, search: o.search, gender: o.gender, language: o.language, country: o.country, limit: num(o.limit, 'limit'),
      });
      if (o.json) {
        console.log(JSON.stringify(res, null, 2));
        return EXIT.OK;
      }
      const p = res.plan;
      if (p) console.log(`Plan: ${p.tier} · voice slots used ${p.voice_slots_used ?? '?'} of ${p.voice_limit ?? '?'}`);
      console.log(res.source === 'library'
        ? 'Voice Library (public). "set-voice <id> --library" adds one to your account (uses a voice slot).'
        : 'Voices in your account (usable on every plan). Add --library to browse the public Voice Library.');
      if (res.filter.country || res.filter.language) {
        console.log(`Filter: ${[res.filter.country && `country ${res.filter.country}`, res.filter.language && `language ${res.filter.language}`].filter(Boolean).join(', ')}`);
      }
      if (!res.voices.length) {
        console.log(res.source === 'account' && (res.filter.country || res.filter.language)
          ? '  (none in your account; try again with --library to search the public Voice Library)'
          : '  (no voices found)');
      }
      for (const v of res.voices) {
        const tags = [v.category, v.gender, v.accent, v.locale || v.language].filter(Boolean).join(', ');
        const flags = [];
        if (v.current) flags.push('CURRENT');
        if (v.source === 'library' && !v.usable_on_your_plan) flags.push(v.live_moderation ? 'not usable in agents' : 'paid plans only');
        if (v.already_added) flags.push('already added');
        console.log(`${String(v.number).padStart(3)}. ${v.current ? '*' : ' '} ${v.voice_id}  ${v.name}${tags ? `  (${tags})` : ''}${flags.length ? `  [${flags.join('; ')}]` : ''}`);
        if (v.preview_url) console.log(`        preview: ${v.preview_url}`);
      }
      if (o.choose && res.voices.length) {
        if (!process.stdin.isTTY) throw new UsageError('--choose needs an interactive terminal. Use: set-voice <voice id>.');
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = (await rl.question('\nNumber of the voice to use (Enter to cancel): ')).trim();
        rl.close();
        if (!answer) return EXIT.OK;
        const pick = res.voices[Number(answer) - 1];
        if (!pick) throw new UsageError(`"${answer}" is not a number from the list.`);
        const done = await setVoice(cfg, pick.voice_id, { voice: pick });
        for (const line of done.steps) console.log(`✓ ${line}`);
      }
      return EXIT.OK;
    }
    case 'languages': {
      const list = listLanguages(cfg);
      if (o.json) console.log(JSON.stringify(list, null, 2));
      else {
        console.log('Languages the call-me agent can speak (set with: set-language <code>):');
        for (const l of list) console.log(`  ${l.current ? '*' : ' '} ${l.code.padEnd(4)} ${l.name}${l.fixed_greeting ? '' : '  (no fixed greeting; opens with the question)'}`);
      }
      return EXIT.OK;
    }
    case 'set-language': {
      const res = await setLanguage(cfg, rest.join(' '));
      if (o.json) console.log(JSON.stringify(res, null, 2));
      else for (const line of res.steps) console.log(`✓ ${line}`);
      return EXIT.OK;
    }
    case 'set-voice': {
      let res;
      try {
        res = await setVoice(cfg, rest.join(' '), { library: o.library, dryRun: o['dry-run'] });
      } catch (err) {
        // In a terminal, let the owner pick from the matches instead of copying an id.
        if (!(err instanceof AmbiguousVoiceError) || !process.stdin.isTTY || o.json) throw err;
        console.log(err.message.replace(/ Use the voice id[^:]*:/, ':'));
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = (await rl.question('\nNumber of the voice to use (Enter to cancel): ')).trim();
        rl.close();
        if (!answer) return EXIT.OK;
        const pick = err.candidates[Number(answer) - 1];
        if (!pick) throw new UsageError(`"${answer}" is not a number from the list.`);
        res = await setVoice(cfg, pick.voice_id, { voice: pick, dryRun: o['dry-run'] });
      }
      if (o.json) console.log(JSON.stringify(res, null, 2));
      else if (res.status === 'dry_run') console.log(`Would use "${res.voice.name}" (${res.voice.voice_id}, from ${res.voice.source})${res.would_add_to_account ? ', adding it to your account first' : ''}. Nothing changed.`);
      else for (const line of res.steps) console.log(`✓ ${line}`);
      return EXIT.OK;
    }
    case 'test-push': {
      const res = await testPush(cfg);
      console.log(`✓ Test notification sent to topic ${res.topic} on ${res.server}. Check your phone.`);
      return EXIT.OK;
    }
    case 'show':
      printObject(show(cfg), o.json);
      return EXIT.OK;
    case 'list-numbers': {
      const list = await listNumbers(cfg);
      if (o.json) console.log(JSON.stringify(list, null, 2));
      else if (!list.length) console.log('No phone numbers imported into ElevenLabs yet. See references/setup.md.');
      else for (const n of list) console.log(`${n.selected ? '*' : ' '} ${n.phone_number_id}  ${n.phone_number}  ${n.provider}  ${n.label || ''}`);
      return EXIT.OK;
    }
    case 'doctor': {
      const res = await doctor(cfg);
      if (o.json) console.log(JSON.stringify(res, null, 2));
      else for (const c of res.checks) console.log(`${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`);
      return res.ok ? EXIT.OK : EXIT.ERROR;
    }
    case 'simulate': {
      const res = await simulate(cfg, rest.join(' ') || 'Should I use Postgres or SQLite?', { reply: o.reply, context: o.context });
      printCallResult(res, o.json);
      return res.status === 'unsupported' ? EXIT.OK : exitCodeFor(res);
    }
    default:
      throw new UsageError(`Unknown command "${cmd}". Run call-me --help.`);
  }
}

main(process.argv.slice(2)).then(
  // exitCode (not process.exit) so piped stdout is fully flushed on macOS.
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    const prefix = err instanceof UsageError || err.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? '' : 'error: ';
    console.error(`call-me: ${prefix}${err.message}`);
    process.exitCode = EXIT.ERROR;
  },
);
