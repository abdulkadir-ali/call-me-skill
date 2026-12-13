import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function tempDir(prefix = 'call-me-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function baseConfig(dir, overrides = {}) {
  return {
    path: path.join(dir, 'config.json'),
    apiKey: 'sk_test_1234567890abcdef',
    toNumber: '+919876543210',
    agentId: 'agent_1',
    phoneNumberId: 'phnum_1',
    apiBase: 'http://unused',
    timeoutSecs: 30,
    pollSecs: 1,
    channel: 'phone',
    ntfyTopic: 'call-me-testtopic123',
    ntfyServer: 'https://ntfy.example',
    ntfyToken: '',
    ...overrides,
  };
}

/** A fake ElevenLabs client that records calls. `conversations` is a queue of GET responses. */
export function fakeClient(over = {}) {
  const calls = [];
  const conversations = over.conversations || [];
  const client = {
    calls,
    listPhoneNumbers: async () => {
      calls.push(['listPhoneNumbers']);
      return over.numbers ?? [{ phone_number_id: 'phnum_1', phone_number: '+15551234567', provider: 'twilio', label: 'call-me' }];
    },
    importTwilioNumber: async (b) => {
      calls.push(['importTwilioNumber', b]);
      return { phone_number_id: 'phnum_imported' };
    },
    createAgent: async (b) => {
      calls.push(['createAgent', b]);
      return { agent_id: 'agent_new' };
    },
    getAgent: async (id) => {
      calls.push(['getAgent', id]);
      if (over.getAgent) return over.getAgent(id);
      return { agent_id: id, name: 'call-me' };
    },
    outboundCall: async (b) => {
      calls.push(['outboundCall', b]);
      return over.outbound ?? { success: true, message: 'ok', conversation_id: 'conv_1', callSid: 'CA1' };
    },
    getConversation: async (id) => {
      calls.push(['getConversation', id]);
      if (over.byId?.[id]) return over.byId[id]();
      return conversations.length > 1 ? conversations.shift() : conversations[0];
    },
    listConversations: async (q) => {
      calls.push(['listConversations', q]);
      const l = over.lists || [{ conversations: [] }];
      return l.length > 1 ? l.shift() : l[0];
    },
    simulateConversation: async (id, b) => {
      calls.push(['simulateConversation', id, b]);
      if (over.simulate) return over.simulate();
      return { simulated_conversation: [], analysis: null };
    },
  };
  return client;
}

/** Deterministic clock: sleep advances time instantly. */
export function fakeTime() {
  let t = 1_700_000_000_000;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}

export const doneConversation = (answer, extra = {}) => ({
  conversation_id: 'conv_1',
  status: 'done',
  metadata: { termination_reason: 'end_call tool was called', call_duration_secs: 42 },
  transcript: [
    { role: 'agent', message: 'Hi, this is call-me. Postgres or SQLite?' },
    { role: 'user', message: answer || 'Hmm.' },
    { role: 'agent', message: null },
  ],
  analysis: {
    call_successful: answer ? 'success' : 'failure',
    transcript_summary: 'Owner was asked about the database.',
    data_collection_results: {
      answer: { data_collection_id: 'answer', value: answer ?? null, rationale: '...' },
      ...extra,
    },
  },
});
