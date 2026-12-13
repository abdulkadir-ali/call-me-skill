# call-me setup

call-me gets a **spoken answer** from you through an ElevenLabs voice agent. The same agent asks,
listens, confirms and hangs up on both channels, and its `answer` goes back to the coding session.

| | **Push** (free) | **Phone** (Twilio, paid) |
|---|---|---|
| How you're reached | Notification → tap → talk in the browser | Your phone rings |
| Cost | ElevenLabs agent minutes only | ElevenLabs minutes, Twilio number (~$1.15/mo) and call minutes |
| Needs | ntfy app, plus data or Wi-Fi | Upgraded Twilio account and a number |
| Setup | ~5 min | ~20 min |

```
                 ┌─ push ──▶ ntfy notification ─tap─▶ voice agent in the browser
coding agent ──▶ call-me ask "…"                                   │
                 └─ phone ─▶ ElevenLabs ─▶ Twilio rings your mobile ─▶ same voice agent
                                    call-me reads the result ──▶ answer to the coding agent
```

**Where to run the commands.** `node scripts/call-me.mjs` below means "from the skill folder"
(the folder that contains `SKILL.md`).

| From | Use |
|---|---|
| Repository root | `node skills/call-me/scripts/call-me.mjs …` or `npm run call-me -- …` |
| Skill folder | `node scripts/call-me.mjs …` |
| Anywhere, after `node install.mjs` | `node ~/.claude/skills/call-me/scripts/call-me.mjs …` (or the `~/.agents`/`~/.cursor` copy) |

---

## 1. ElevenLabs API key (both channels)

1. In ElevenLabs, go to Developers → API Keys → **Create key**. If you restrict it, give it
   **read and write access to ElevenLabs Agents**, or you'll get HTTP 403.
2. Give the key to call-me **in your own terminal, never in an AI chat**. Either:
   - put `export ELEVENLABS_API_KEY=sk_...` in `~/.zshrc` (call-me picks it up automatically), or
   - pass `--api-key sk_...` to setup, which saves it in the private config file.

## 2A. Push channel (free)

1. **Install ntfy** on your phone: the free "ntfy" app from Google Play or F-Droid (Android) or
   the App Store (iPhone). No account is needed. Allow notifications. On Android, set the topic to
   **priority 5 / alarm sound** so you can't miss it.
2. **Run setup:** `node scripts/call-me.mjs setup --channel push`. It creates the voice agent and a
   **private random topic** (`call-me-k3j9x…`), and saves `~/.config/call-me/config.json` (mode 600).
3. **Subscribe:** in ntfy tap **+**, enter the topic exactly as printed, and keep the server
   `ntfy.sh`.
4. **Test:**
   - `node scripts/call-me.mjs test-push`: you should get a notification. Tap it, then allow the
     microphone.
   - `npm run test:live:push`: tap the notification, answer, and wait for the goodbye. It should
     print `status: answered`.

**Notes:**
- **The topic is a password.** Anyone who knows it can read your notifications (question and agent
  link). Don't share it or commit `config.json`. ntfy.sh caches messages for about 12 hours. To
  rotate it: `setup --channel push --ntfy-topic call-me-<new-random>`, then resubscribe.
- **Self-hosted ntfy:** `--ntfy-server https://ntfy.example.com` and, if needed, `--ntfy-token tk_...`.
- **Public agent page.** The talk-to page only works while the agent's **authentication is off**
  (the setup default). Anyone with the agent id could use your minutes, which is one more reason to
  keep the topic private. If the page asks you to sign in, turn authentication off in the agent's
  security settings at https://elevenlabs.io/app/agents.
- **Timing.** `ask` waits 5 minutes. If you're slower, the agent gets `status: pending` and later
  runs `result --last --wait 120`.

## 2B. Phone channel (Twilio, paid)

> **Free Twilio trials don't work** (as of Dec 2026). New trials start at $0 with "75 free
> minutes" on a *Try out Voice* page.
> - That page's "From" number isn't yours, so ElevenLabs can't import it.
> - Buying a number fails with **21404** ("must verify a phone number").
> - Verified Caller IDs redirects to Upgrade.
> - API verification fails with **10002**.
>
> Use push, or upgrade. *Older* trials that still have credit and a Verified Caller IDs page can
> work, but they only call verified numbers, you must **press a key** after Twilio's trial message,
> and the credit runs out fast.

**B1. Twilio** (menu names change; if one isn't found, search the console for it):
1. **Upgrade.** Click Upgrade, add a card and top up the minimum (~$20).
2. **Buy a number.** Phone numbers & senders → Phone Numbers → **Buy a number**, with **Voice**
   capability. A **US** number is simplest. Indian (+91) and some other local numbers need
   regulatory documents, and a US number can still call your mobile.
3. **Geo permissions.** Voice → Settings → **Geo permissions**: tick your mobile's country (India
   for +91). Unticked countries are blocked.
4. **Credentials**, one pair:
   - **Account SID `AC…` + Auth Token**, both on the Console home page. Simplest.
   - **API key** (Account → API keys & tokens → Standard): **`SK…` + its own Secret**, which is
     shown once. Never pair `SK…` with the Auth Token.

*Optional check:* list what the account owns. Your number must appear under
`IncomingPhoneNumbers`. This is zsh and keeps the credentials out of your history:
```bash
read -r "TW_SID?Account SID (AC...): "; read -rs "TW_TOKEN?Auth Token: "; echo
for kind in IncomingPhoneNumbers OutgoingCallerIds; do echo "== $kind"
  curl -s -u "$TW_SID:$TW_TOKEN" "https://api.twilio.com/2010-04-01/Accounts/$TW_SID/$kind.json" \
    | grep -o '"phone_number": *"[^"]*"' || echo "(none, or wrong credentials)"; done
```

**B2. Import the number you bought** (not your mobile) into ElevenLabs. Agents live in a separate
part of the app, **ElevenAgents**; the normal home page has no Agents menu.
1. Open https://elevenlabs.io/app/agents and go to **Channels → Telephony**
   (https://elevenlabs.io/app/agents/channels/telephony). If the links redirect, find ElevenAgents
   in the switcher at the top left.
2. Click **+ Import number** and choose **From Twilio**. Fill in:
   - Label: `call-me`
   - Phone Number: `+1XXXXXXXXXX`
   - Twilio SID: `AC…` or `SK…`
   - Twilio Token (or *Auth Token*): the matching token or secret
3. Click **Import**. ElevenLabs configures Twilio itself. You don't need to assign an agent, because
   call-me picks one per call.

Or skip the dashboard: setup can import the number and finish B3 in one step. Run it in your own
terminal, because it contains secrets:
```bash
node scripts/call-me.mjs setup --channel phone --to +91XXXXXXXXXX \
  --twilio-number +1XXXXXXXXXX --twilio-sid ACxxxxxxxx --twilio-token xxxxxxxx
```

**B3. Setup:** `node scripts/call-me.mjs setup --channel phone --to +91XXXXXXXXXX`
- `--to` is **your mobile** in E.164 format: `+`, the country code, no spaces, no leading 0.
- Setup picks the imported number (if you have several, pass `--phone-number-id`; see
  `list-numbers`), creates or reuses the agent, and saves the config.

**B4. Test:**
- `node scripts/call-me.mjs doctor`
- `CALL_ME_LIVE=1 npm run test:live:call` places a real call.
- From the dashboard: Telephony → **Outbound call** → agent `call-me (coding session relay)` → your
  mobile → **Send Test Call**. The agent asks its placeholder question, "Should I continue?".

## Both channels

`node scripts/call-me.mjs setup --channel both --to +91XXXXXXXXXX --default-channel push`

- `ask` uses the **default channel**. With `both`, that's `phone` unless you pass
  `--default-channel push`.
- A single question can override it: "call me by phone for this one" → `ask --via phone "…"`.
- Re-running setup is safe. It keeps the agent and topic and changes only what you pass.

---

## Voice (optional)

The agent starts with ElevenLabs' default voice. A change applies to both channels from the next
question. Each listed voice has a preview link, and `doctor` shows the current one.

```bash
node scripts/call-me.mjs voices [--search bella]               # voices in your account
node scripts/call-me.mjs voices --library --search indian      # public Voice Library
node scripts/call-me.mjs voices --library --country IN [--language ta] [--gender female]
node scripts/call-me.mjs voices --library --country IN --choose    # numbered list → type a number
node scripts/call-me.mjs set-voice "Bella"                     # by name or voice id
node scripts/call-me.mjs set-voice <id> --library [--dry-run]  # a library voice; --dry-run changes nothing
node scripts/call-me.mjs setup --channel push --voice "Bella"  # or choose it during setup
```

- **`--country`** takes a code, name or accent (`IN`, `India`, `UK`, `US`, `AE`, …). It matches
  locale (`hi-IN`, `ta-IN`, `en-IN`) and accent ("indian"), and mixes a country's languages. An
  unknown country lists the supported ones. Your own voices are mostly US/UK, so for other
  countries add `--library`.
- **`--choose`** needs an interactive terminal. In an AI session, use `set-voice <id>`.
- **`set-voice`** changes only the voice and keeps the other speech settings.

**Free vs paid ElevenLabs plans:**

| Voice | Free | Paid |
|---|---|---|
| Already in your account (default/premade, or created, cloned or saved) | ✓ | ✓ |
| Library voice usable by free users | ✓ uses a slot | ✓ uses a slot |
| Library voice for paid plans only | ✗ `[paid plans only]`, refused | ✓ uses a slot |
| Live-moderated voice | ✗ `[not usable in agents]` | ✗ `[not usable in agents]` |

- call-me reads your plan and refuses voices your plan can't use **before changing anything**.
  It adds a library voice to My Voices first and checks that you have a free **voice slot**
  (`voices` shows e.g. `voice slots used 0 of 10`). It follows ElevenLabs' per-voice
  `free_users_allowed` flag, so it stays correct if ElevenLabs changes the rules.
- **Slots full:** delete an unused voice in My Voices, use one of your own voices, or upgrade.
- **"No model found for this voice":** that voice doesn't work with the agent's speech model. Pick
  another.
- **Legacy *Default* voices stop working after 31 Dec 2026.** If the agent goes silent, run
  `voices` and `set-voice`.

## Language (optional)

About 40 languages, including Hindi, Tamil, Telugu, Bengali, Marathi, Spanish, French, German,
Arabic, Japanese and Chinese, on both channels.

```bash
node scripts/call-me.mjs languages                            # * marks the current one
node scripts/call-me.mjs set-language hi                      # or "Hindi"; "en" to go back
node scripts/call-me.mjs setup --channel push --language hi   # or choose it during setup
```

- **What `set-language` changes:**
  - speech recognition listens for that language;
  - the agent speaks only that language;
  - the greeting switches to that language (languages marked "no fixed greeting" open with the
    question);
  - an English-only model is swapped for its multilingual version (`eleven_flash_v2` →
    `eleven_flash_v2_5`).
- **Questions and answers:** questions can still be written in English, and the agent asks them in
  your language. The **answer always comes back in English**; the transcript keeps the original.
- **Native voice:** use one that speaks the language, or it will sound foreign. `set-language`
  warns you. To find one: `voices --library --language hi --country IN`, then
  `set-voice <id> --library`.
- **Greetings** were translated by the developer, not by native speakers. To fix one, edit
  `LANGUAGES` in `scripts/lib/locales.mjs`, then run `set-language` again.

---

## Configuration

The config lives in `~/.config/call-me/config.json` (mode 600; `$CALL_ME_CONFIG` overrides the
path). Environment variables win over the file. `show` prints it masked; `doctor` checks it
against ElevenLabs and ntfy.

| File key | Env var | Meaning |
|---|---|---|
| `elevenlabsApiKey` | `CALL_ME_ELEVENLABS_API_KEY` / `ELEVENLABS_API_KEY` | ElevenLabs API key |
| `agentId` | `CALL_ME_AGENT_ID` | Voice agent (created by setup) |
| `channel` | `CALL_ME_CHANNEL` | Default channel: `push` or `phone` |
| `ntfyTopic` / `ntfyServer` / `ntfyToken` | `CALL_ME_NTFY_TOPIC` / `_SERVER` / `_TOKEN` | Push topic, server (default `https://ntfy.sh`), token |
| `toNumber` | `CALL_ME_TO_NUMBER` | Phone: your mobile (E.164) |
| `phoneNumberId` | `CALL_ME_PHONE_NUMBER_ID` | Phone: ElevenLabs id of the Twilio number |
| `language` | `CALL_ME_LANGUAGE` | Agent language (default `en`) |
| `timeoutSecs` | `CALL_ME_TIMEOUT_SECS` | How long `ask` waits (default 300) |

Other setup flags:
- `--recreate-agent`: build a fresh agent.
- `--language <code|name>`: the agent's language.
- `--voice <name|id>`: the agent's voice.

## Troubleshooting

| Symptom | Fix |
|---|---|
| HTTP 401 | Wrong or revoked ElevenLabs key |
| HTTP 403 | The key lacks Agents read/write permission |
| `not configured for the push/phone channel` | Run `setup --channel push`, or `setup --channel phone --to …` (needs an imported Twilio number) |
| Push: no notification | Topic mismatch (check `show`), ntfy notifications off, or battery saver. Try `test-push`. |
| Push: page asks to sign in | Turn off the agent's authentication (see the push notes) |
| Push: agent can't hear you | Allow the microphone for elevenlabs.io |
| `status: pending` | Not tapped yet, or call still running. Run `result --last --wait 120`. |
| HTTP 422 on a phone `ask` | Wrong `phoneNumberId` or `agentId`, or the number isn't E.164. Run `doctor`. |
| Phone never rings | Geo permissions are off for your country |
| `status: no_answer` | No clear answer, or the call wasn't picked up. Check `transcript`. |
| Twilio import: *"not found … as either an incoming number or verified caller ID"* | Twilio says that account doesn't own the number. Either it's the trial's *Try out Voice* number (buy one, B1); or the SID/token belong to another account, or `SK…` is paired with the Auth Token (use `AC…` + Auth Token from the account that owns it); or there's a typo or space. Run the B1 check. |

Conversation history for both channels: https://elevenlabs.io/app/agents/history
