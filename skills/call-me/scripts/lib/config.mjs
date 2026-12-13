// Configuration: environment variables override the config file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const E164 = /^\+[1-9]\d{7,14}$/;
export const DEFAULT_API_BASE = 'https://api.elevenlabs.io';
export const DEFAULT_TIMEOUT_SECS = 300;
export const DEFAULT_NTFY_SERVER = 'https://ntfy.sh';
export const CHANNELS = ['push', 'phone'];

export function configDir(env = process.env) {
  if (env.CALL_ME_CONFIG) return path.dirname(env.CALL_ME_CONFIG);
  const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'call-me');
}

export function configPath(env = process.env) {
  return env.CALL_ME_CONFIG || path.join(configDir(env), 'config.json');
}

export function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new Error(`Could not read ${file}: ${err.message}`);
  }
}

/** Resolve the effective config. Env vars win over the file. */
export function loadConfig(env = process.env) {
  const file = configPath(env);
  const f = readJsonFile(file);
  const phoneOnly = (f.phoneNumberId || env.CALL_ME_PHONE_NUMBER_ID) && !(f.ntfyTopic || env.CALL_ME_NTFY_TOPIC);
  return {
    path: file,
    apiKey: env.CALL_ME_ELEVENLABS_API_KEY || env.ELEVENLABS_API_KEY || f.elevenlabsApiKey || '',
    toNumber: env.CALL_ME_TO_NUMBER || f.toNumber || '',
    agentId: env.CALL_ME_AGENT_ID || f.agentId || '',
    phoneNumberId: env.CALL_ME_PHONE_NUMBER_ID || f.phoneNumberId || '',
    apiBase: (env.CALL_ME_API_BASE || f.apiBase || DEFAULT_API_BASE).replace(/\/+$/, ''),
    timeoutSecs: Number(env.CALL_ME_TIMEOUT_SECS || f.timeoutSecs || DEFAULT_TIMEOUT_SECS),
    pollSecs: Number(env.CALL_ME_POLL_SECS || f.pollSecs || 3),
    // Default channel for `ask`: push (free ntfy + browser voice) or phone (Twilio call).
    channel: env.CALL_ME_CHANNEL || f.channel || (phoneOnly ? 'phone' : 'push'),
    ntfyTopic: env.CALL_ME_NTFY_TOPIC || f.ntfyTopic || '',
    ntfyServer: (env.CALL_ME_NTFY_SERVER || f.ntfyServer || DEFAULT_NTFY_SERVER).replace(/\/+$/, ''),
    ntfyToken: env.CALL_ME_NTFY_TOKEN || f.ntfyToken || '',
    // Language the agent speaks (ISO 639-1 code); set with setup --language or set-language.
    language: env.CALL_ME_LANGUAGE || f.language || 'en',
  };
}

/** Write JSON readable only by the owner (0600), atomically. */
export function writePrivateJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

export function saveConfig(file, cfg) {
  const out = { elevenlabsApiKey: cfg.apiKey, agentId: cfg.agentId, channel: cfg.channel };
  if (cfg.toNumber) out.toNumber = cfg.toNumber;
  if (cfg.phoneNumberId) out.phoneNumberId = cfg.phoneNumberId;
  if (cfg.ntfyTopic) out.ntfyTopic = cfg.ntfyTopic;
  if (cfg.ntfyServer && cfg.ntfyServer !== DEFAULT_NTFY_SERVER) out.ntfyServer = cfg.ntfyServer;
  if (cfg.ntfyToken) out.ntfyToken = cfg.ntfyToken;
  if (cfg.language && cfg.language !== 'en') out.language = cfg.language;
  if (cfg.apiBase && cfg.apiBase !== DEFAULT_API_BASE) out.apiBase = cfg.apiBase;
  if (cfg.timeoutSecs && cfg.timeoutSecs !== DEFAULT_TIMEOUT_SECS) out.timeoutSecs = cfg.timeoutSecs;
  writePrivateJson(file, out);
}

export function maskKey(key) {
  if (!key) return '(not set)';
  if (key.length <= 10) return '****';
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export function maskNumber(n) {
  if (!n) return '(not set)';
  return n.length > 6 ? `${n.slice(0, 3)}…${n.slice(-3)}` : '***';
}

export function validateNumber(n) {
  if (!E164.test(n || '')) {
    throw new UsageError(
      `Phone number "${n || ''}" is not in E.164 format. Use + and country code, no spaces, e.g. +919876543210.`,
    );
  }
  return n;
}

export function validateChannel(ch) {
  if (!CHANNELS.includes(ch)) throw new UsageError(`Unknown channel "${ch}". Use push or phone.`);
  return ch;
}

/** Names of required settings that are missing for a channel. */
export function missingForCall(cfg, channel = cfg.channel) {
  const names = { apiKey: 'ElevenLabs API key', agentId: 'agent id' };
  if (channel === 'phone') Object.assign(names, { toNumber: 'owner mobile number', phoneNumberId: 'ElevenLabs phone number id' });
  else Object.assign(names, { ntfyTopic: 'ntfy push topic' });
  return Object.keys(names).filter((k) => !cfg[k]).map((k) => names[k]);
}

export class UsageError extends Error {}
