// End-to-end: runs the real CLI as a child process against a local mock ElevenLabs server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from './helpers.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'call-me', 'scripts', 'call-me.mjs');
const KEY = 'sk_e2e_secret_key_value';

let server;
let base;
const state = { polls: 0, requests: [], ntfy: [], pushRid: null, pushStart: 0 };

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      state.requests.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
      const send = (status, obj) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      // --- fake ntfy server (JSON publish to "/", health check)
      if (req.method === 'GET' && req.url === '/v1/health') return send(200, { healthy: true });
      if (req.method === 'POST' && req.url === '/') {
        const msg = JSON.parse(body);
        state.ntfy.push(msg);
        state.pushRid = new URL(msg.click).searchParams.get('var_request_id');
        state.pushStart = Math.floor(Date.now() / 1000);
        return send(200, { id: 'n1', event: 'message', topic: msg.topic });
      }
      // --- fake ElevenLabs
      if (req.headers['xi-api-key'] !== KEY) return send(401, { detail: { message: 'Invalid API key' } });
      if (req.method === 'GET' && req.url.startsWith('/v1/convai/conversations?')) {
        const conversations = state.pushRid ? [{ conversation_id: 'conv_push', start_time_unix_secs: state.pushStart }] : [];
        return send(200, { conversations, has_more: false });
      }
      if (req.method === 'GET' && req.url === '/v1/convai/conversations/conv_push') {
        return send(200, {
          conversation_id: 'conv_push',
          status: 'done',
          conversation_initiation_client_data: { dynamic_variables: { request_id: state.pushRid } },
          transcript: [{ role: 'user', message: 'Use the blue theme.' }],
          analysis: { call_successful: 'success', transcript_summary: 'Picked blue.', data_collection_results: { answer: { value: 'Use the blue theme' } } },
        });
      }
      if (req.method === 'GET' && req.url === '/v1/convai/phone-numbers') {
        return send(200, [{ phone_number_id: 'phnum_e2e', phone_number: '+15551234567', provider: 'twilio', label: 'call-me' }]);
      }
      if (req.method === 'POST' && req.url === '/v1/convai/agents/create') return send(200, { agent_id: 'agent_e2e' });
      if (req.method === 'GET' && req.url.startsWith('/v1/convai/agents/')) return send(200, { agent_id: 'agent_e2e', name: 'call-me' });
      if (req.method === 'POST' && req.url === '/v1/convai/twilio/outbound-call') {
        state.polls = 0;
        return send(200, { success: true, message: 'ok', conversation_id: 'conv_e2e', callSid: 'CA_e2e' });
      }
      if (req.method === 'GET' && req.url === '/v1/convai/conversations/conv_e2e') {
        state.polls++;
        if (state.polls < 3) return send(200, { conversation_id: 'conv_e2e', status: 'in-progress', transcript: [] });
        return send(200, {
          conversation_id: 'conv_e2e',
          status: 'done',
          transcript: [
            { role: 'agent', message: 'Should I deploy to staging?' },
            { role: 'user', message: 'Yes, deploy to staging.' },
          ],
          analysis: {
            call_successful: 'success',
            transcript_summary: 'Owner approved staging deploy.',
            data_collection_results: { answer: { data_collection_id: 'answer', value: 'Deploy to staging', rationale: 'said yes' } },
          },
        });
      }
      send(404, { detail: 'not found' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function run(args, env) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH, ...env } }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr }),
    );
  });
}

test('setup → doctor → ask → result, through the real CLI', async () => {
  const dir = tempDir();
  const env = { CALL_ME_CONFIG: path.join(dir, 'config.json'), CALL_ME_API_BASE: base, CALL_ME_POLL_SECS: '0.05', HOME: dir };

  const s = await run(['setup', '--api-key', KEY, '--to', '+919876543210'], env);
  assert.equal(s.code, 0, s.stderr);
  assert.match(s.stdout, /Created voice agent agent_e2e/);
  assert.equal(fs.statSync(env.CALL_ME_CONFIG).mode & 0o777, 0o600);

  const d = await run(['doctor'], env);
  assert.equal(d.code, 0, d.stdout + d.stderr);

  const show = await run(['show'], env);
  assert.doesNotMatch(show.stdout, /sk_e2e_secret_key_value/);

  const a = await run(['ask', 'Should I deploy to staging?', '--context', 'Tests pass'], env);
  assert.equal(a.code, 0, a.stdout + a.stderr);
  assert.match(a.stdout, /status: answered/);
  assert.match(a.stdout, /answer: Deploy to staging/);
  assert.match(a.stderr, /calling the owner now/);

  const sent = state.requests.find((r) => r.url === '/v1/convai/twilio/outbound-call').body;
  assert.equal(sent.to_number, '+919876543210');
  assert.equal(sent.conversation_initiation_client_data.dynamic_variables.context, 'Tests pass');

  const r = await run(['result', '--last', '--json'], env);
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).answer, 'Deploy to staging');
});

test('ask --timeout 0 returns pending with exit code 3', async () => {
  const dir = tempDir();
  const env = {
    CALL_ME_API_BASE: base, CALL_ME_CONFIG: path.join(dir, 'c.json'), CALL_ME_POLL_SECS: '1',
    ELEVENLABS_API_KEY: KEY, CALL_ME_TO_NUMBER: '+919876543210', CALL_ME_AGENT_ID: 'agent_e2e', CALL_ME_PHONE_NUMBER_ID: 'phnum_e2e',
  };
  const a = await run(['ask', 'Q?', '--timeout', '0'], env);
  assert.equal(a.code, 3);
  assert.match(a.stdout, /status: pending/);
  assert.match(a.stdout, /result --last/);
});

test('unconfigured ask exits 1 with a setup hint', async () => {
  const dir = tempDir();
  const a = await run(['ask', 'Q?'], { CALL_ME_CONFIG: path.join(dir, 'none.json'), HOME: dir });
  assert.equal(a.code, 1);
  assert.match(a.stderr, /not configured/);
});

test('wrong API key is reported clearly', async () => {
  const dir = tempDir();
  const d = await run(['doctor'], {
    CALL_ME_CONFIG: path.join(dir, 'c.json'), CALL_ME_API_BASE: base, ELEVENLABS_API_KEY: 'sk_wrong_wrong_wrong', HOME: dir,
  });
  assert.equal(d.code, 1);
  assert.match(d.stdout, /✗ API key accepted by ElevenLabs: HTTP 401/);
});

test('push channel: setup → test-push → ask, through the real CLI', async () => {
  const dir = tempDir();
  const env = {
    CALL_ME_CONFIG: path.join(dir, 'config.json'), CALL_ME_API_BASE: base, CALL_ME_POLL_SECS: '0.05', HOME: dir,
    ELEVENLABS_API_KEY: KEY,
  };
  const s = await run(['setup', '--channel', 'push', '--ntfy-server', base], env);
  assert.equal(s.code, 0, s.stderr);
  assert.match(s.stdout, /subscribe to topic\s+call-me-[a-z0-9]+/);
  const saved = JSON.parse(fs.readFileSync(env.CALL_ME_CONFIG, 'utf8'));
  assert.equal(saved.channel, 'push');
  assert.equal(saved.toNumber, undefined);

  const d = await run(['doctor'], env);
  assert.equal(d.code, 0, d.stdout + d.stderr);
  assert.match(d.stdout, /\[push\] ntfy server reachable/);

  const t = await run(['test-push'], env);
  assert.equal(t.code, 0, t.stderr);
  assert.equal(state.ntfy.at(-1).title, 'call-me test');

  const a = await run(['ask', 'Blue or green theme?'], env);
  assert.equal(a.code, 0, a.stdout + a.stderr);
  assert.match(a.stdout, /channel: push/);
  assert.match(a.stdout, /answer: Use the blue theme/);
  const note = state.ntfy.at(-1);
  assert.equal(note.topic, saved.ntfyTopic);
  assert.equal(note.priority, 5);
  assert.equal(note.actions[0].label, 'Answer by voice');
  assert.match(note.click, /^https:\/\/elevenlabs\.io\/app\/talk-to\?agent_id=agent_e2e&var_question=Blue/);
});
