import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildAgentPayload, buildLanguagePatch, firstMessage, modelForLanguage } from '../skills/call-me/scripts/lib/agent-template.mjs';
import { resolveCountry, resolveLanguage, voiceMatches } from '../skills/call-me/scripts/lib/locales.mjs';
import { listLanguages, setLanguage } from '../skills/call-me/scripts/lib/commands.mjs';
import { listVoices } from '../skills/call-me/scripts/lib/voices.mjs';
import { baseConfig, tempDir } from './helpers.mjs';

test('languages resolve by code or name', () => {
  assert.equal(resolveLanguage('hi').name, 'Hindi');
  assert.equal(resolveLanguage('Spanish').code, 'es');
  assert.throws(() => resolveLanguage('klingon'), /Unknown language/);
});

test('countries resolve by code, name, demonym and UK alias', () => {
  assert.equal(resolveCountry('in').name, 'India');
  assert.equal(resolveCountry('India').code, 'IN');
  assert.equal(resolveCountry('indian').code, 'IN');
  assert.equal(resolveCountry('UK').code, 'GB');
  assert.throws(() => resolveCountry('Atlantis'), /Unknown country[\s\S]*IN India/);
});

test('voiceMatches uses locale region, accent and verified languages', () => {
  const IN = resolveCountry('IN');
  assert.ok(voiceMatches({ locale: 'hi-IN', language: 'hi' }, { country: IN }));
  assert.ok(voiceMatches({ accent: 'indian', language: 'en' }, { country: IN, language: 'en' }));
  assert.ok(voiceMatches({ labels: { accent: 'american' }, verified_languages: [{ language: 'hi', locale: 'hi-IN' }] }, { country: IN, language: 'hi' }));
  assert.ok(!voiceMatches({ locale: 'en-US', accent: 'american', language: 'en' }, { country: IN }));
  assert.ok(!voiceMatches({ locale: 'hi-IN', language: 'hi' }, { country: IN, language: 'ta' }));
});

test('new agent in Hindi gets a Hindi greeting and language instruction', () => {
  const p = buildAgentPayload({ language: 'hi' });
  assert.equal(p.conversation_config.agent.language, 'hi');
  assert.match(p.conversation_config.agent.first_message, /^नमस्ते.*\{\{question\}\}$/);
  assert.match(p.conversation_config.agent.prompt.prompt, /speak ONLY in Hindi/);
  assert.match(p.platform_settings.data_collection.answer.description, /IN ENGLISH/);
});

test('English agent stays as before', () => {
  const p = buildAgentPayload({});
  assert.equal(p.conversation_config.agent.language, 'en');
  assert.doesNotMatch(p.conversation_config.agent.prompt.prompt, /speak ONLY/);
});

test('languages without a fixed greeting open with the question', () => {
  assert.equal(firstMessage('gu'), '{{question}}');
});

test('English-only models are swapped for multilingual ones', () => {
  assert.equal(modelForLanguage('eleven_flash_v2', 'hi'), 'eleven_flash_v2_5');
  assert.equal(modelForLanguage('eleven_turbo_v2', 'es'), 'eleven_turbo_v2_5');
  assert.equal(modelForLanguage('eleven_v4_turbo', 'hi'), 'eleven_v4_turbo');
  assert.equal(modelForLanguage('eleven_flash_v2', 'en'), 'eleven_flash_v2');
});

test('language patch keeps tools, voice and other settings', () => {
  const agent = {
    conversation_config: {
      agent: { language: 'en', first_message: 'x', prompt: { prompt: 'old', built_in_tools: { end_call: { name: 'end_call' } }, llm: 'gpt-4o' } },
      tts: { voice_id: 'v1', model_id: 'eleven_flash_v2', stability: 0.4 },
    },
  };
  const p = buildLanguagePatch(agent, 'ta');
  const a = p.conversation_config.agent;
  assert.equal(a.language, 'ta');
  assert.deepEqual(a.prompt.built_in_tools, { end_call: { name: 'end_call' } });
  assert.equal(a.prompt.llm, 'gpt-4o');
  assert.match(a.prompt.prompt, /speak ONLY in Tamil/);
  assert.deepEqual(p.conversation_config.tts, { voice_id: 'v1', model_id: 'eleven_flash_v2_5', stability: 0.4 });
});

function agentClient({ voiceLangs = [] } = {}) {
  const calls = [];
  return {
    calls,
    getAgent: async () => ({
      conversation_config: { agent: { language: 'en', prompt: { prompt: 'p' } }, tts: { voice_id: 'v1', model_id: 'eleven_flash_v2' } },
    }),
    updateAgent: async (id, body) => calls.push(['updateAgent', id, body]),
    searchVoices: async () => ({ voices: [{ voice_id: 'v1', name: 'Bella', verified_languages: voiceLangs }] }),
  };
}

test('set-language updates the agent and only the language in the config file', async () => {
  const cfg = baseConfig(tempDir());
  fs.writeFileSync(cfg.path, JSON.stringify({ agentId: 'agent_1', channel: 'push' }));
  const client = agentClient();
  const res = await setLanguage(cfg, 'Hindi', { makeClient: () => client });
  assert.equal(res.language, 'hi');
  assert.equal(client.calls[0][2].conversation_config.agent.language, 'hi');
  assert.ok(res.steps.some((s) => /multilingual eleven_flash_v2_5/.test(s)));
  assert.ok(res.steps.some((s) => /not verified for Hindi/.test(s)), 'warns when the voice does not speak it');
  const saved = JSON.parse(fs.readFileSync(cfg.path, 'utf8'));
  assert.deepEqual(saved, { agentId: 'agent_1', channel: 'push', language: 'hi' }, 'API key from env is not written to the file');
});

test('no voice warning when the voice is verified for the language', async () => {
  const cfg = baseConfig(tempDir());
  const res = await setLanguage(cfg, 'hi', { makeClient: () => agentClient({ voiceLangs: [{ language: 'hi' }] }) });
  assert.ok(!res.steps.some((s) => /not verified/.test(s)));
});

test('languages list marks the current one', () => {
  const list = listLanguages({ language: 'hi' });
  assert.equal(list.find((l) => l.current).code, 'hi');
  assert.ok(list.length >= 30);
});

test('voices --country filters account voices and numbers them', async () => {
  const client = {
    getSubscription: async () => ({ tier: 'free' }),
    getAgent: async () => ({ conversation_config: { tts: { voice_id: 'b' } } }),
    searchVoices: async ({ pageSize }) => {
      assert.equal(pageSize, 100, 'filters fetch a larger page');
      return {
        voices: [
          { voice_id: 'a', name: 'Amy', labels: { accent: 'british' } },
          { voice_id: 'b', name: 'Bob', labels: { accent: 'american', gender: 'male' } },
          { voice_id: 'c', name: 'Cara', labels: { accent: 'american', gender: 'female' } },
        ],
      };
    },
  };
  const res = await listVoices(baseConfig(tempDir()), { country: 'US', gender: 'female' }, { makeClient: () => client });
  assert.deepEqual(res.voices.map((v) => [v.number, v.name]), [[1, 'Cara']]);
  const all = await listVoices(baseConfig(tempDir()), { country: 'United States' }, { makeClient: () => client });
  assert.deepEqual(all.voices.map((v) => v.name), ['Bob', 'Cara']);
  assert.equal(all.voices[0].current, true);
});

test('voices --library --country queries each local language and interleaves them', async () => {
  const queries = [];
  const client = {
    getSubscription: async () => ({ tier: 'starter' }),
    getAgent: async () => ({}),
    searchLibrary: async (q) => {
      queries.push(q);
      if (q.language === 'hi') return { voices: [{ voice_id: 'h1', name: 'H1', locale: 'hi-IN', language: 'hi' }, { voice_id: 'h2', name: 'H2', locale: 'hi-IN', language: 'hi' }] };
      if (q.language === 'ta') return { voices: [{ voice_id: 't1', name: 'T1', locale: 'ta-IN', language: 'ta' }] };
      if (q.accent === 'indian') return { voices: [{ voice_id: 'e1', name: 'E1', accent: 'indian', language: 'en' }] };
      return { voices: [{ voice_id: 'us', name: 'US', locale: 'en-US', language: 'en' }] }; // must be filtered out
    },
  };
  const res = await listVoices(baseConfig(tempDir()), { library: true, country: 'IN', limit: 5 }, { makeClient: () => client });
  assert.ok(queries.some((q) => q.locale === 'hi-IN'));
  assert.ok(queries.some((q) => q.accent === 'indian'));
  assert.deepEqual(res.voices.map((v) => v.voice_id).slice(0, 3), ['h1', 't1', 'e1']);
  assert.ok(!res.voices.some((v) => v.voice_id === 'us'));
});
