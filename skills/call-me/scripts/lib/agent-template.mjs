// The ElevenLabs voice agent that setup creates, and the per-call request body.
import { LANGUAGES } from './locales.mjs';

export const AGENT_NAME = 'call-me (coding session relay)';
export const MAX_QUESTION_CHARS = 500;
export const MAX_CONTEXT_CHARS = 800;

export const SYSTEM_PROMPT = `You are "call-me", a short, polite voice assistant. An AI coding assistant is working for the person you are talking to (the project owner) and needs their input to continue. You reach them either by phone or in their browser after they tap a notification.

Context from the coding session (may be empty): {{context}}
The question you must get answered: {{question}}

How to run the call:
1. You have already greeted them and asked the question in your first message. If they did not hear it, repeat it.
2. Listen to the answer. If it is unclear or incomplete, ask one short follow-up question.
3. If they ask about the background, answer ONLY from the context above. If it does not say, tell them you don't know and that the coding assistant will continue with whatever they decide.
4. Read their answer back in one sentence and ask them to confirm. Then say goodbye and end the call with the end_call tool.
5. If they say they are busy, want to be called later, or refuse to answer, accept it politely, say goodbye and end the call.
Keep every turn short; this is a voice conversation. Never invent an answer for them. Never read out code, file paths or secrets.`;

export const FIRST_MESSAGE = `${LANGUAGES.en.greeting} {{question}}`;

// English-only TTS models and their multilingual counterparts.
const MULTILINGUAL_MODEL = { eleven_turbo_v2: 'eleven_turbo_v2_5', eleven_flash_v2: 'eleven_flash_v2_5' };

export function systemPrompt(language = 'en') {
  if (language === 'en') return SYSTEM_PROMPT;
  const name = LANGUAGES[language]?.name || language;
  return `${SYSTEM_PROMPT}

Language: speak ONLY in ${name}, for the whole conversation. The question and context may be written in English or another language; ask them naturally in ${name}. Code words, product names and technical terms may stay in English.`;
}

export function firstMessage(language = 'en') {
  if (language === 'en') return FIRST_MESSAGE;
  const greeting = LANGUAGES[language]?.greeting;
  // Without a fixed greeting the agent opens with the question; the coding agent may write it in any language.
  return greeting ? `${greeting} {{question}}` : '{{question}}';
}

/** Model to use for a language: English-only models are swapped for their multilingual version. */
export function modelForLanguage(currentModel, language) {
  if (language === 'en' || !currentModel) return currentModel;
  return MULTILINGUAL_MODEL[currentModel] || currentModel;
}

/** PATCH body that switches an existing agent to another language, keeping its other settings. */
export function buildLanguagePatch(agent, language) {
  const cc = agent?.conversation_config || {};
  const currentPrompt = cc.agent?.prompt || {};
  const patch = {
    conversation_config: {
      agent: {
        ...(cc.agent || {}),
        language,
        first_message: firstMessage(language),
        prompt: { ...currentPrompt, prompt: systemPrompt(language) },
      },
    },
    platform_settings: { data_collection: DATA_COLLECTION },
  };
  const model = modelForLanguage(cc.tts?.model_id, language);
  if (cc.tts || model) patch.conversation_config.tts = { ...(cc.tts || {}), ...(model ? { model_id: model } : {}) };
  return patch;
}

export const DATA_COLLECTION = {
  answer: {
    type: 'string',
    description:
      "Whatever the owner answered to the question the agent asked at the start of the call, as confirmed on the call, written IN ENGLISH (translate it if the conversation was in another language) as a short, self-contained statement. Any answer counts: a short yes or no, a choice between options, a confirmation, feedback, or a test or non-technical question. Include enough of the question for the answer to make sense on its own (for example \"Yes, they can hear clearly; no changes wanted\"). Leave it empty ONLY if the owner gave no answer at all.",
  },
  call_back_later: {
    type: 'boolean',
    description: 'True if the owner said they are busy or asked to be called back later instead of answering.',
  },
};

export function buildAgentPayload({ name = AGENT_NAME, language = 'en', voiceId, llm } = {}) {
  const prompt = {
    prompt: systemPrompt(language),
    built_in_tools: {
      end_call: { name: 'end_call', description: '', params: { system_tool_type: 'end_call' } },
    },
  };
  if (llm) prompt.llm = llm;
  const conversation_config = {
    agent: {
      first_message: firstMessage(language),
      language,
      prompt,
      dynamic_variables: {
        dynamic_variable_placeholders: { question: 'Should I continue?', context: '', request_id: '' },
      },
    },
  };
  if (voiceId) conversation_config.tts = { voice_id: voiceId };
  return {
    name,
    tags: ['call-me'],
    conversation_config,
    platform_settings: { data_collection: DATA_COLLECTION },
  };
}

export function clip(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function buildOutboundBody(cfg, question, context = '') {
  return {
    agent_id: cfg.agentId,
    agent_phone_number_id: cfg.phoneNumberId,
    to_number: cfg.toNumber,
    conversation_initiation_client_data: {
      dynamic_variables: {
        question: clip(question, MAX_QUESTION_CHARS),
        context: clip(context, MAX_CONTEXT_CHARS),
      },
    },
  };
}
