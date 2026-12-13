// Push channel (free): an ntfy notification carrying an ElevenLabs talk-to link.
// The owner taps it and talks to the same voice agent in their phone's browser.
import crypto from 'node:crypto';

export const DEFAULT_NTFY_SERVER = 'https://ntfy.sh';
export const TALK_TO_BASE = 'https://elevenlabs.io/app/talk-to';

/** Random, hard-to-guess topic name: on ntfy.sh, anyone who knows the topic can read it. */
export function randomTopic() {
  return `call-me-${crypto.randomBytes(12).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}

export function newRequestId() {
  return crypto.randomBytes(8).toString('hex');
}

/** talk-to URL with the question passed as dynamic variables (var_<name> query parameters). */
export function buildTalkUrl(agentId, vars) {
  const u = new URL(TALK_TO_BASE);
  u.searchParams.set('agent_id', agentId);
  for (const [k, v] of Object.entries(vars)) if (v !== undefined && v !== '') u.searchParams.set(`var_${k}`, v);
  return u.toString();
}

/** Publish via ntfy's JSON API (UTF-8 safe). */
export async function publishNtfy({ server, topic, token, title, message, click, priority = 5, fetchImpl = globalThis.fetch }) {
  const body = {
    topic,
    title,
    message,
    priority,
    tags: ['telephone_receiver'],
  };
  if (click) {
    body.click = click;
    body.actions = [{ action: 'view', label: 'Answer by voice', url: click, clear: true }];
  }
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetchImpl(server.replace(/\/+$/, '') + '/', { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (err) {
    throw new Error(`Could not reach the ntfy server ${server}: ${err.message}`);
  }
  if (!res.ok) {
    const text = (await res.text()).slice(0, 200);
    throw new Error(`ntfy refused the notification (HTTP ${res.status}). ${text}`);
  }
  return res.json().catch(() => ({}));
}

export async function ntfyHealthy(server, fetchImpl = globalThis.fetch) {
  try {
    const res = await fetchImpl(server.replace(/\/+$/, '') + '/v1/health');
    if (!res.ok) return false;
    const d = await res.json().catch(() => ({}));
    return d.healthy !== false;
  } catch {
    return false;
  }
}
