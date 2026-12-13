// Minimal ElevenLabs Agents Platform client (no dependencies).
export class ApiError extends Error {
  constructor(status, body, message) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

function detailText(body) {
  if (!body) return '';
  if (typeof body === 'string') return body.slice(0, 300);
  const d = body.detail ?? body.message ?? body.error;
  if (Array.isArray(d)) return d.map((e) => `${(e.loc || []).join('.')}: ${e.msg}`).join('; ');
  if (d && typeof d === 'object') return d.message || d.status || JSON.stringify(d).slice(0, 300);
  return d ? String(d) : JSON.stringify(body).slice(0, 300);
}

export function describeError(status, body) {
  const detail = detailText(body);
  const hints = {
    401: 'ElevenLabs rejected the API key. Check it, or re-run setup.',
    403: 'The API key lacks permission. Give it read/write access to ElevenLabs Agents (Conversational AI).',
    404: 'Not found. The agent or phone number id may be wrong or deleted; run "doctor" or re-run setup.',
    422: 'ElevenLabs rejected the request.',
    429: 'Rate limited or out of credits/concurrency on ElevenLabs.',
  };
  const hint = hints[status] || (status >= 500 ? 'ElevenLabs server error; try again shortly.' : 'Request failed.');
  return `HTTP ${status}: ${hint}${detail ? ` Details: ${detail}` : ''}`;
}

export function createClient({ apiKey, apiBase, fetchImpl = globalThis.fetch, sleep = defaultSleep, retries = 3 }) {
  async function request(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(apiBase + path, {
          method,
          headers: { 'xi-api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (err) {
        if (method === 'GET' && attempt < retries) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw new ApiError(0, null, `Network error talking to ElevenLabs: ${err.message}`);
      }
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      if (res.ok) return data;
      // Only GETs are retried: retrying a POST could place a second phone call.
      if (method === 'GET' && (res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      throw new ApiError(res.status, data, describeError(res.status, data));
    }
  }

  const enc = encodeURIComponent;
  return {
    listPhoneNumbers: () => request('GET', '/v1/convai/phone-numbers'),
    importTwilioNumber: ({ phoneNumber, label, sid, token }) =>
      request('POST', '/v1/convai/phone-numbers', { provider: 'twilio', phone_number: phoneNumber, label, sid, token }),
    createAgent: (payload) => request('POST', '/v1/convai/agents/create', payload),
    getAgent: (id) => request('GET', `/v1/convai/agents/${enc(id)}`),
    outboundCall: (payload) => request('POST', '/v1/convai/twilio/outbound-call', payload),
    getConversation: (id) => request('GET', `/v1/convai/conversations/${enc(id)}`),
    listConversations: ({ agentId, pageSize = 20 }) =>
      request('GET', `/v1/convai/conversations?agent_id=${enc(agentId)}&page_size=${pageSize}`),
    updateAgent: (id, payload) => request('PATCH', `/v1/convai/agents/${enc(id)}`, payload),
    getSubscription: () => request('GET', '/v1/user/subscription'),
    // Voices in the account ("My Voices", default/premade voices included).
    searchVoices: ({ search, voiceIds, pageSize = 30 } = {}) => {
      const q = new URLSearchParams({ page_size: String(pageSize), include_total_count: 'false' });
      if (search) q.set('search', search);
      for (const id of voiceIds || []) q.append('voice_ids', id);
      return request('GET', `/v2/voices?${q}`);
    },
    // Public Voice Library (community voices).
    searchLibrary: ({ search, gender, language, locale, accent, pageSize = 20 } = {}) => {
      const q = new URLSearchParams({ page_size: String(pageSize) });
      if (search) q.set('search', search);
      if (gender) q.set('gender', gender);
      if (language) q.set('language', language);
      if (locale) q.set('locale', locale);
      if (accent) q.set('accent', accent);
      return request('GET', `/v1/shared-voices?${q}`);
    },
    addSharedVoice: (publicOwnerId, voiceId, newName) =>
      request('POST', `/v1/voices/add/${enc(publicOwnerId)}/${enc(voiceId)}`, { new_name: newName }),
    simulateConversation: (agentId, payload) =>
      request('POST', `/v1/convai/agents/${enc(agentId)}/simulate-conversation`, payload),
  };
}
