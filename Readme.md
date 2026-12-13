# call-me: let your coding agent phone you for input

`call-me` is an Agent Skill for **Claude Code**, **OpenAI Codex** and **Cursor**. When the coding
agent needs a decision from you, an **ElevenLabs voice agent** asks you the question, listens to
your answer, confirms it, and hands the answer back so the agent can continue. It can reach you in
two ways:

- **Push (free):** a notification from the free [ntfy](https://ntfy.sh) app. Tap it and talk to
  the agent in your phone's browser.
- **Phone:** a real call to your mobile through a **Twilio** number (needs a paid Twilio
  account).

The skill only runs when you mention it in the session, for example `/call-me`, `$call-me`,
`@call-me`, "use call-me if you get stuck", or "call me before deploying".

## Contents

```
skills/call-me/            ← the skill: the same folder works in all three tools
  SKILL.md                 instructions the coding agent reads
  agents/openai.yaml       Codex metadata (invocation policy)
  scripts/call-me.mjs      CLI: setup · ask · result · voices · set-voice · languages · set-language ·
                           test-push · doctor · show · list-numbers · simulate
  scripts/lib/             config, ElevenLabs client, ntfy push, voices, languages/countries, voice-agent template, commands
  references/setup.md      setup guide: push (ntfy) and phone (Twilio) channels
  config.example.json
install.mjs                installs the skill for Claude Code / Codex / Cursor
test/                      unit + end-to-end tests (mock API) and opt-in live tests
```

It needs only Node.js 18.17 or newer, with no npm dependencies.

## Quick start

1. **Choose and set up a channel.** Follow
   [skills/call-me/references/setup.md](skills/call-me/references/setup.md).
   - The push channel is free and takes about 5 minutes.
   - The phone channel needs an upgraded Twilio account and a number imported into ElevenLabs.
2. **Install the skill:**
   ```bash
   node install.mjs                                    # all tools, for every project (user scope)
   node install.mjs --scope project --project ~/code/my-app   # or into one repo only
   node install.mjs --tools claude,codex               # pick tools
   node install.mjs --uninstall                        # remove
   ```

   | Tool | User scope | Project scope | How you invoke it |
   |---|---|---|---|
   | Claude Code | `~/.claude/skills/call-me` | `.claude/skills/call-me` | `/call-me …` or mention "call-me" |
   | Codex | `~/.agents/skills/call-me` | `.agents/skills/call-me` | `$call-me …` or mention "call-me" |
   | Cursor | `~/.cursor/skills/call-me` | `.cursor/skills/call-me` and `.cursor/rules/call-me.mdc` | `@call-me` / `/call-me` or mention "call-me" |
3. **Configure it once per machine**, in your own terminal so the key never enters a chat:
   ```bash
   export ELEVENLABS_API_KEY=sk_...      # or pass --api-key to setup
   node skills/call-me/scripts/call-me.mjs setup --channel push                       # free
   node skills/call-me/scripts/call-me.mjs setup --channel phone --to +91XXXXXXXXXX   # Twilio
   node skills/call-me/scripts/call-me.mjs doctor
   ```
   - Setup creates the voice agent in ElevenLabs and saves `~/.config/call-me/config.json` with
     permissions 600.
   - For push, it also generates a private ntfy topic to subscribe to in the app.
   - For phone, it finds your imported Twilio number.
   - `--channel both` configures both; `--default-channel` picks which one `ask` uses.
4. **Optional: voice and language.** `voices --library --country IN` lists voices from a
   country, and `--choose` lets you pick one from a numbered list. `set-language hi` makes the
   agent speak Hindi (about 40 languages; answers still come back in English).
   **Changing the voice:** `voices` lists them, with `--library` for the public
   Voice Library. `set-voice "<name or id>"` switches the agent. It respects your ElevenLabs plan:
   on the free plan it refuses paid-only library voices, and it checks voice slots before adding a
   library voice. See "Choosing the agent's voice" in `setup.md`.
5. **Use it in a session:**
   > /call-me Refactor the payment module. If you need a decision, call me.

## Invocation

The `SKILL.md` description tells the model to use the skill **only** when you name call-me. That
is what makes "use call-me if you get stuck" work in plain prose. To restrict it to the explicit
command only:

- **Claude Code:** add `disable-model-invocation: true` to the frontmatter of the installed
  `SKILL.md`. Only `/call-me` will then run it.
- **Codex:** set `allow_implicit_invocation: false` in `agents/openai.yaml`. Only `$call-me` will
  then run it.
- **Cursor:** delete the `description:` line from `.cursor/rules/call-me.mdc`. The rule then
  applies only when you @-mention it.

## Testing

| Command | What it does | Cost |
|---|---|---|
| `npm test` | 86 unit and end-to-end tests for both channels. The real CLI runs against a local mock ElevenLabs and ntfy server. | free, offline |
| `npm run test:live:doctor` | Checks your real key, agent, push topic and Twilio number | free |
| `npm run test:live:push` | Sends a **real** push notification. You tap it and answer by voice. | ElevenLabs minutes only |
| `npm run test:live:simulate` | Text-only conversation with a fake owner, no phone call | a few credits; ElevenLabs is retiring this endpoint, and the test reports that cleanly |
| `CALL_ME_LIVE=1 npm run test:live:call` | Places a **real** call to your mobile and expects an answer | one short call: ElevenLabs and Twilio minutes |

- `call-me ask "…" --dry-run` prints the exact request or talk-to link without calling or
  notifying anyone.
- `call-me test-push` sends a single test notification.

## Output contract (for agents)

`ask` and `result` print a `CALL-ME RESULT` block, or JSON with `--json`, containing `status`,
`answer`, `summary` and `transcript`.

| Exit code | Meaning |
|---|---|
| 0 | answered |
| 1 | error or not configured |
| 2 | no answer, call back later, or failed |
| 3 | still in progress; continue with `result --last --wait 120` |

## Privacy and safety

- The API key is never printed (it is masked in `show` and `doctor`), and the config file is
  owner-only.
- Questions and context are spoken aloud and stored in your ElevenLabs conversation history. The
  skill tells agents never to include secrets or code in them.
- Push: the question travels through the ntfy server inside the notification and the talk-to
  link. The random topic acts as the password, so keep it private, or point call-me at a
  self-hosted ntfy server with a token.
- Questions are clipped to 500 characters and context to 800.
- POST requests are never retried automatically, so one `ask` can never place two calls.
