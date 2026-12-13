// Choosing the voice of the call-me agent, on free and paid ElevenLabs plans.
//
// - Voices already in the account ("My Voices": default/premade, generated, cloned, saved) work on every plan.
// - Voice Library (community) voices must first be added to the account. That needs a free voice
//   slot, and on the free plan only voices marked free_users_allowed can be used.
// - Voices with live moderation cannot be used in ElevenLabs Agents.
import { ApiError, createClient } from './api.mjs';
import { UsageError } from './config.mjs';
import { resolveCountry, resolveLanguage, voiceMatches } from './locales.mjs';

const withDeps = (deps) => ({ makeClient: createClient, ...deps });

/** Several voices match a name; carries the candidates so a terminal can offer a numbered pick. */
export class AmbiguousVoiceError extends UsageError {
  constructor(message, candidates) {
    super(message);
    this.candidates = candidates;
  }
}

export function isFreeTier(sub) {
  return String(sub?.tier || '').toLowerCase() === 'free';
}

export function planSummary(sub) {
  if (!sub) return null;
  return {
    tier: sub.tier ?? 'unknown',
    voice_slots_used: sub.voice_slots_used ?? null,
    voice_limit: sub.voice_limit ?? null,
    slots_left: sub.voice_limit != null && sub.voice_slots_used != null ? Math.max(0, sub.voice_limit - sub.voice_slots_used) : null,
  };
}

function describeAccountVoice(v) {
  const l = v.labels || {};
  return {
    source: 'account',
    voice_id: v.voice_id,
    name: v.name,
    category: v.category || null,
    gender: l.gender || null,
    accent: l.accent || null,
    language: l.language || (v.verified_languages || []).map((x) => x.language).filter(Boolean).join('/') || null,
    description: l.description || l.descriptive || v.description || null,
    preview_url: v.preview_url || null,
  };
}

function describeLibraryVoice(v, free) {
  const usable = !v.live_moderation_enabled && (!free || v.free_users_allowed !== false);
  return {
    source: 'library',
    voice_id: v.voice_id,
    public_owner_id: v.public_owner_id,
    name: v.name,
    category: v.category || null,
    gender: v.gender || null,
    accent: v.accent || null,
    language: v.language || null,
    locale: v.locale || null,
    description: v.descriptive || v.description || null,
    preview_url: v.preview_url || null,
    free_users_allowed: v.free_users_allowed ?? null,
    live_moderation: !!v.live_moderation_enabled,
    usable_on_your_plan: usable,
    already_added: !!v.is_added_by_user,
  };
}

async function currentVoiceId(client, agentId) {
  if (!agentId) return null;
  try {
    const agent = await client.getAgent(agentId);
    return agent?.conversation_config?.tts?.voice_id ?? null;
  } catch {
    return null;
  }
}

/** List voices: the account's own voices, or the public Voice Library with --library. */
/** Name of the voice the agent currently uses (for doctor/show). */
export async function describeCurrentVoice(client, agentId) {
  const id = await currentVoiceId(client, agentId);
  if (!id) return null;
  const res = await client.searchVoices({ voiceIds: [id], pageSize: 5 }).catch(() => null);
  const v = res?.voices?.find((x) => x.voice_id === id);
  return { voice_id: id, name: v?.name ?? null, category: v?.category ?? null };
}

export async function listVoices(cfg, opts = {}, deps = {}) {
  deps = withDeps(deps);
  if (!cfg.apiKey) throw new UsageError('ElevenLabs API key not configured. Run setup first.');
  const client = deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });
  const sub = await client.getSubscription().catch(() => null);
  const free = isFreeTier(sub);
  const current = await currentVoiceId(client, cfg.agentId);

  const country = opts.country ? resolveCountry(opts.country) : null;
  const language = opts.language ? resolveLanguage(opts.language).code : null;
  const filter = { country, language };
  const limit = opts.limit || (opts.library ? 20 : 30);

  let voices;
  if (opts.library) {
    const raw = country ? await libraryByCountry(client, country, { ...opts, language }) : (
      await client.searchLibrary({ search: opts.search, gender: opts.gender, language, pageSize: limit })
    )?.voices || [];
    voices = raw.filter((v) => voiceMatches(v, filter)).slice(0, limit).map((v) => describeLibraryVoice(v, free));
  } else {
    // Account voices: fetch a larger page when filtering, then filter on labels / verified languages.
    const filtering = country || language;
    const raw = (await client.searchVoices({ search: opts.search, pageSize: filtering ? 100 : limit }))?.voices || [];
    voices = raw
      .filter((v) => !opts.gender || (v.labels?.gender || '').toLowerCase() === opts.gender.toLowerCase())
      .filter((v) => voiceMatches(v, filter))
      .slice(0, limit)
      .map(describeAccountVoice);
  }
  voices.forEach((v, i) => {
    v.current = v.voice_id === current;
    v.number = i + 1;
  });
  return {
    plan: planSummary(sub),
    current_voice_id: current,
    source: opts.library ? 'library' : 'account',
    filter: { country: country ? `${country.code} (${country.name})` : null, language },
    voices,
  };
}

/** Voice Library voices for a country: one query per local language (by locale) plus the English accent. */
async function libraryByCountry(client, country, { search, gender, language, limit = 20 }) {
  const langs = language ? [language] : country.languages;
  const queries = langs.map((l) => ({ language: l, locale: `${l}-${country.code}` }));
  if (!language || language === 'en') queries.push({ accent: country.demonym });
  // Query each local language (and the English accent), then interleave so every language shows up.
  const buckets = [];
  for (const q of queries) {
    const res = await client.searchLibrary({ search, gender, pageSize: Math.max(limit, 30), ...q }).catch(() => null);
    buckets.push((res?.voices || []).filter((v) => voiceMatches(v, { country, language: q.language })));
  }
  const seen = new Map();
  for (let i = 0; buckets.some((b) => i < b.length); i++) {
    for (const b of buckets) if (b[i] && !seen.has(b[i].voice_id)) seen.set(b[i].voice_id, b[i]);
  }
  return [...seen.values()];
}

/** Find a voice by id or name: the account first, then (if allowed) the Voice Library. */
async function resolveVoice(client, query, { library, free }) {
  const q = query.trim();
  const lower = q.toLowerCase();
  if (!library) {
    const byId = await client.searchVoices({ voiceIds: [q], pageSize: 5 }).catch(() => null);
    const hit = byId?.voices?.find((v) => v.voice_id === q);
    if (hit) return describeAccountVoice(hit);
    const byName = (await client.searchVoices({ search: q, pageSize: 30 }))?.voices || [];
    const exact = byName.filter((v) => v.name?.toLowerCase() === lower);
    const pick = exact.length === 1 ? exact : byName.filter((v) => v.name?.toLowerCase().startsWith(lower));
    if (pick.length === 1) return describeAccountVoice(pick[0]);
    if (pick.length > 1 || byName.length > 1) {
      const cands = (pick.length ? pick : byName).slice(0, 10).map(describeAccountVoice);
      const list = cands.map((v, i) => `  ${i + 1}. ${v.voice_id}  ${v.name}`).join('\n');
      throw new AmbiguousVoiceError(`"${q}" matches several voices in your account. Use the voice id:\n${list}`, cands);
    }
  }
  const lib = (await client.searchLibrary({ search: q, pageSize: 30 }))?.voices || [];
  const byIdLib = lib.find((v) => v.voice_id === q);
  if (byIdLib) return describeLibraryVoice(byIdLib, free);
  const exactLib = lib.filter((v) => v.name?.toLowerCase() === lower);
  if (exactLib.length === 1) return describeLibraryVoice(exactLib[0], free);
  if (!exactLib.length && lib.length === 1) return describeLibraryVoice(lib[0], free);
  const candidates = exactLib.length ? exactLib : lib;
  if (candidates.length > 1) {
    const cands = candidates.slice(0, 10).map((v) => describeLibraryVoice(v, free));
    const list = cands
      .map((v, i) => `  ${i + 1}. ${v.voice_id}  ${v.name}${v.accent ? ` (${v.accent})` : ''}${v.usable_on_your_plan ? '' : '  [not usable]'}`)
      .join('\n');
    throw new AmbiguousVoiceError(`"${q}" matches several Voice Library voices. Use the voice id with --library:\n${list}`, cands);
  }
  throw new UsageError(
    `No voice found for "${q}". List options with "voices" (your account) or "voices --library --search <text>" (Voice Library).`,
  );
}

function explainVoiceError(err) {
  const text = `${err.message} ${JSON.stringify(err.body ?? '')}`.toLowerCase();
  if (text.includes('free user') || text.includes('not available for free') || err.status === 402) {
    return new UsageError('ElevenLabs says this voice is not available on the free plan. Pick a voice marked usable_on_your_plan, or upgrade.');
  }
  if (text.includes('no model found')) {
    return new UsageError('ElevenLabs says this voice does not work with the agent\'s speech model ("No model found for this voice"). Pick another voice.');
  }
  if (text.includes('limit') && text.includes('voice')) {
    return new UsageError('Your voice slots are full. Delete a voice you do not use under My Voices in ElevenLabs, or upgrade.');
  }
  return err;
}

/** Set the agent's voice. Adds a Voice Library voice to the account first when needed. */
export async function setVoice(cfg, query, opts = {}, deps = {}) {
  deps = withDeps(deps);
  if (!cfg.apiKey || !cfg.agentId) throw new UsageError('Run setup first (needs an API key and an agent).');
  if (!opts.voice && (!query || !query.trim())) throw new UsageError('Give a voice id or name, e.g. set-voice "Rachel". List them with "voices".');
  const client = deps.makeClient({ apiKey: cfg.apiKey, apiBase: cfg.apiBase });
  const sub = await client.getSubscription().catch(() => null);
  const free = isFreeTier(sub);
  const steps = [];

  const voice = opts.voice || (await resolveVoice(client, query, { library: opts.library, free }));
  let voiceId = voice.voice_id;

  if (voice.source === 'library') {
    if (voice.live_moderation) throw new UsageError(`"${voice.name}" has live moderation enabled, and ElevenLabs Agents cannot use such voices. Pick another.`);
    if (free && voice.free_users_allowed === false) {
      throw new UsageError(
        `"${voice.name}" is only available on paid ElevenLabs plans, and you are on the free plan. ` +
          'Pick a library voice marked usable_on_your_plan ("voices --library"), one of your own voices ("voices"), or upgrade.',
      );
    }
    if (voice.already_added) {
      steps.push(`"${voice.name}" is already in your account.`);
    } else {
      const plan = planSummary(sub);
      if (plan?.slots_left === 0) {
        throw new UsageError(
          `Adding "${voice.name}" needs a free voice slot, and all ${plan.voice_limit} are used. ` +
            'Delete a voice under My Voices in ElevenLabs, choose one of your own voices ("voices"), or upgrade.',
        );
      }
      if (opts.dryRun) return { status: 'dry_run', voice, would_add_to_account: true, plan: planSummary(sub) };
      try {
        const added = await client.addSharedVoice(voice.public_owner_id, voice.voice_id, opts.name || voice.name);
        voiceId = added?.voice_id || voice.voice_id;
      } catch (err) {
        throw explainVoiceError(err);
      }
      steps.push(`Added "${voice.name}" from the Voice Library to your account${plan?.slots_left != null ? ` (${plan.slots_left - 1} voice slot(s) left)` : ''}.`);
    }
  }
  if (opts.dryRun) return { status: 'dry_run', voice, plan: planSummary(sub) };

  // Keep the rest of the agent's TTS settings: read them, change only voice_id.
  const agent = await client.getAgent(cfg.agentId);
  const tts = { ...(agent?.conversation_config?.tts || {}), voice_id: voiceId };
  try {
    await client.updateAgent(cfg.agentId, { conversation_config: { tts } });
  } catch (err) {
    throw err instanceof ApiError ? explainVoiceError(err) : err;
  }
  steps.push(`The call-me agent now speaks with "${voice.name}" (${voiceId}).`);
  return { status: 'voice_set', voice_id: voiceId, name: voice.name, source: voice.source, plan: planSummary(sub), steps };
}
