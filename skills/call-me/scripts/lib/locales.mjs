// Languages the call-me agent can speak, and countries for filtering voices.
import { UsageError } from './config.mjs';

// greeting: the agent's opening words before the question. null = no fixed greeting
// (the agent then opens with the question itself).
export const LANGUAGES = {
  en: { name: 'English', greeting: 'Hi, this is call-me from your coding session. Your assistant needs your input.' },
  hi: { name: 'Hindi', greeting: 'नमस्ते, यह आपके कोडिंग सेशन से call-me है। आपके असिस्टेंट को आपके इनपुट की ज़रूरत है।' },
  ta: { name: 'Tamil', greeting: 'வணக்கம், இது உங்கள் கோடிங் அமர்விலிருந்து call-me. உங்கள் உதவியாளருக்கு உங்கள் பதில் தேவை.' },
  te: { name: 'Telugu', greeting: 'నమస్తే, ఇది మీ కోడింగ్ సెషన్ నుండి call-me. మీ అసిస్టెంట్‌కు మీ సమాధానం కావాలి.' },
  bn: { name: 'Bengali', greeting: 'নমস্কার, এটি আপনার কোডিং সেশন থেকে call-me। আপনার সহকারীর আপনার মতামত দরকার।' },
  mr: { name: 'Marathi', greeting: 'नमस्कार, हा तुमच्या कोडिंग सेशनमधून call-me आहे. तुमच्या असिस्टंटला तुमचं उत्तर हवं आहे.' },
  gu: { name: 'Gujarati', greeting: null },
  kn: { name: 'Kannada', greeting: null },
  ml: { name: 'Malayalam', greeting: null },
  pa: { name: 'Punjabi', greeting: null },
  ur: { name: 'Urdu', greeting: null },
  es: { name: 'Spanish', greeting: 'Hola, soy call-me, de tu sesión de programación. Tu asistente necesita tu respuesta.' },
  fr: { name: 'French', greeting: 'Bonjour, ici call-me, de votre session de programmation. Votre assistant a besoin de votre avis.' },
  de: { name: 'German', greeting: 'Hallo, hier ist call-me aus Ihrer Programmiersitzung. Ihr Assistent braucht Ihre Eingabe.' },
  pt: { name: 'Portuguese', greeting: 'Olá, aqui é o call-me, da sua sessão de programação. Seu assistente precisa da sua resposta.' },
  it: { name: 'Italian', greeting: 'Ciao, sono call-me, dalla tua sessione di programmazione. Il tuo assistente ha bisogno di una tua risposta.' },
  nl: { name: 'Dutch', greeting: 'Hallo, dit is call-me vanuit je programmeersessie. Je assistent heeft je input nodig.' },
  pl: { name: 'Polish', greeting: 'Cześć, tu call-me z Twojej sesji programistycznej. Twój asystent potrzebuje Twojej odpowiedzi.' },
  ru: { name: 'Russian', greeting: 'Здравствуйте, это call-me из вашей сессии программирования. Вашему ассистенту нужен ваш ответ.' },
  uk: { name: 'Ukrainian', greeting: null },
  tr: { name: 'Turkish', greeting: 'Merhaba, kodlama oturumunuzdan call-me arıyor. Asistanınızın yanıtınıza ihtiyacı var.' },
  ar: { name: 'Arabic', greeting: 'مرحبًا، معك call-me من جلسة البرمجة الخاصة بك. مساعدك يحتاج إلى رأيك.' },
  ja: { name: 'Japanese', greeting: 'こんにちは、コーディングセッションの call-me です。アシスタントがあなたの判断を必要としています。' },
  zh: { name: 'Chinese', greeting: '你好，我是来自你编程会话的 call-me。你的助手需要你的意见。' },
  ko: { name: 'Korean', greeting: '안녕하세요, 코딩 세션의 call-me입니다. 어시스턴트가 당신의 의견이 필요합니다.' },
  id: { name: 'Indonesian', greeting: 'Halo, ini call-me dari sesi coding Anda. Asisten Anda membutuhkan jawaban Anda.' },
  ms: { name: 'Malay', greeting: null },
  fil: { name: 'Filipino', greeting: null },
  vi: { name: 'Vietnamese', greeting: null },
  sv: { name: 'Swedish', greeting: null },
  no: { name: 'Norwegian', greeting: null },
  da: { name: 'Danish', greeting: null },
  fi: { name: 'Finnish', greeting: null },
  cs: { name: 'Czech', greeting: null },
  sk: { name: 'Slovak', greeting: null },
  el: { name: 'Greek', greeting: null },
  ro: { name: 'Romanian', greeting: null },
  hu: { name: 'Hungarian', greeting: null },
  bg: { name: 'Bulgarian', greeting: null },
  hr: { name: 'Croatian', greeting: null },
  sw: { name: 'Swahili', greeting: null },
};

// demonym: the accent label ElevenLabs uses for voices from that country (lowercase).
export const COUNTRIES = {
  US: { name: 'United States', demonym: 'american', languages: ['en', 'es'] },
  GB: { name: 'United Kingdom', demonym: 'british', languages: ['en'] },
  IE: { name: 'Ireland', demonym: 'irish', languages: ['en'] },
  AU: { name: 'Australia', demonym: 'australian', languages: ['en'] },
  NZ: { name: 'New Zealand', demonym: 'new zealand', languages: ['en'] },
  CA: { name: 'Canada', demonym: 'canadian', languages: ['en', 'fr'] },
  ZA: { name: 'South Africa', demonym: 'south african', languages: ['en'] },
  NG: { name: 'Nigeria', demonym: 'nigerian', languages: ['en'] },
  KE: { name: 'Kenya', demonym: 'kenyan', languages: ['en', 'sw'] },
  IN: { name: 'India', demonym: 'indian', languages: ['hi', 'en', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml', 'pa', 'ur'] },
  PK: { name: 'Pakistan', demonym: 'pakistani', languages: ['ur', 'en', 'pa'] },
  BD: { name: 'Bangladesh', demonym: 'bangladeshi', languages: ['bn', 'en'] },
  LK: { name: 'Sri Lanka', demonym: 'sri lankan', languages: ['ta', 'en'] },
  SG: { name: 'Singapore', demonym: 'singaporean', languages: ['en', 'zh', 'ms', 'ta'] },
  MY: { name: 'Malaysia', demonym: 'malaysian', languages: ['ms', 'en', 'zh', 'ta'] },
  PH: { name: 'Philippines', demonym: 'filipino', languages: ['fil', 'en'] },
  ID: { name: 'Indonesia', demonym: 'indonesian', languages: ['id'] },
  VN: { name: 'Vietnam', demonym: 'vietnamese', languages: ['vi'] },
  CN: { name: 'China', demonym: 'chinese', languages: ['zh'] },
  TW: { name: 'Taiwan', demonym: 'taiwanese', languages: ['zh'] },
  JP: { name: 'Japan', demonym: 'japanese', languages: ['ja'] },
  KR: { name: 'South Korea', demonym: 'korean', languages: ['ko'] },
  AE: { name: 'United Arab Emirates', demonym: 'emirati', languages: ['ar', 'en'] },
  SA: { name: 'Saudi Arabia', demonym: 'saudi', languages: ['ar'] },
  EG: { name: 'Egypt', demonym: 'egyptian', languages: ['ar'] },
  TR: { name: 'Turkey', demonym: 'turkish', languages: ['tr'] },
  DE: { name: 'Germany', demonym: 'german', languages: ['de'] },
  AT: { name: 'Austria', demonym: 'austrian', languages: ['de'] },
  CH: { name: 'Switzerland', demonym: 'swiss', languages: ['de', 'fr', 'it'] },
  FR: { name: 'France', demonym: 'french', languages: ['fr'] },
  BE: { name: 'Belgium', demonym: 'belgian', languages: ['nl', 'fr'] },
  NL: { name: 'Netherlands', demonym: 'dutch', languages: ['nl'] },
  ES: { name: 'Spain', demonym: 'spanish', languages: ['es'] },
  PT: { name: 'Portugal', demonym: 'portuguese', languages: ['pt'] },
  IT: { name: 'Italy', demonym: 'italian', languages: ['it'] },
  PL: { name: 'Poland', demonym: 'polish', languages: ['pl'] },
  SE: { name: 'Sweden', demonym: 'swedish', languages: ['sv'] },
  NO: { name: 'Norway', demonym: 'norwegian', languages: ['no'] },
  DK: { name: 'Denmark', demonym: 'danish', languages: ['da'] },
  FI: { name: 'Finland', demonym: 'finnish', languages: ['fi'] },
  RU: { name: 'Russia', demonym: 'russian', languages: ['ru'] },
  UA: { name: 'Ukraine', demonym: 'ukrainian', languages: ['uk'] },
  MX: { name: 'Mexico', demonym: 'mexican', languages: ['es'] },
  AR: { name: 'Argentina', demonym: 'argentine', languages: ['es'] },
  CO: { name: 'Colombia', demonym: 'colombian', languages: ['es'] },
  BR: { name: 'Brazil', demonym: 'brazilian', languages: ['pt'] },
};

export function resolveLanguage(input) {
  const q = String(input || '').trim().toLowerCase();
  if (!q) throw new UsageError('Give a language, e.g. hi or Hindi. List them with "languages".');
  if (LANGUAGES[q]) return { code: q, ...LANGUAGES[q] };
  const byName = Object.entries(LANGUAGES).find(([, l]) => l.name.toLowerCase() === q);
  if (byName) return { code: byName[0], ...byName[1] };
  throw new UsageError(`Unknown language "${input}". Run "languages" to see the supported ones.`);
}

export function resolveCountry(input) {
  const q = String(input || '').trim();
  if (!q) throw new UsageError('Give a country code or name, e.g. IN or India.');
  const up = q.toUpperCase();
  if (up === 'UK') return { code: 'GB', ...COUNTRIES.GB };
  if (COUNTRIES[up]) return { code: up, ...COUNTRIES[up] };
  const lower = q.toLowerCase();
  const hit = Object.entries(COUNTRIES).find(([, c]) => c.name.toLowerCase() === lower || c.demonym === lower);
  if (hit) return { code: hit[0], ...hit[1] };
  const list = Object.entries(COUNTRIES).map(([k, c]) => `${k} ${c.name}`).join(', ');
  throw new UsageError(`Unknown country "${input}". Supported: ${list}`);
}

const region = (locale) => String(locale || '').split(/[-_]/)[1]?.toUpperCase() || '';

/** Does a voice (library or account shape) belong to this country / language? */
export function voiceMatches(v, { country, language }) {
  const langs = [
    { language: v.language, locale: v.locale, accent: v.accent },
    { language: v.labels?.language, locale: v.labels?.locale, accent: v.labels?.accent },
    ...(v.verified_languages || []),
  ];
  const okLang = !language || langs.some((l) => (l.language || '').toLowerCase() === language);
  const okCountry =
    !country ||
    langs.some(
      (l) =>
        region(l.locale) === country.code ||
        (l.accent || '').toLowerCase().includes(country.demonym) ||
        (country.code === 'GB' && /\b(british|english|scottish|welsh)\b/i.test(l.accent || '')),
    );
  return okLang && okCountry;
}
