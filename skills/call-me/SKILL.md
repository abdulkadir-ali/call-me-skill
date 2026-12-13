---
name: call-me
description: Reaches the project owner through an ElevenLabs voice agent, either with a free push notification that opens a voice chat in their phone's browser or with a real phone call over Twilio. It asks them a question by voice and returns their answer to the session. Use ONLY when the user explicitly names call-me in this session, for example "/call-me", "$call-me", "@call-me", "use call-me" or "call me if you need my input". Never use it on your own initiative, and never just because a question came up when the user has not mentioned call-me.
---

# call-me

Gets a spoken answer from the owner through an ElevenLabs voice agent. The agent reads your question
out loud, listens to the answer, confirms it and ends the conversation. The script then prints the
answer and transcript. There are two channels, and the owner picks the default during setup:

- **push** (free): the owner's phone gets an ntfy notification. Tapping it opens the voice agent in
  the browser. The answer arrives when they get to it, so allow a few minutes.
- **phone**: a real call to the owner's mobile through a Twilio number.

Use the default channel. Add `--via phone` or `--via push` only if the user asks for that
channel.

The agent speaks the owner's configured language (see `show`). You may write the question in
English; the voice agent asks it in that language. The `answer` always comes back in English.

## When to use it

- The user invoked it directly (`/call-me`, `$call-me`, `@call-me`) or named it in a message.
- The user left a standing instruction such as "call me if you get stuck". Later in the same
  session, call only when you are blocked on a decision you cannot make yourself.
- Do not call for status updates, for things you can find out yourself, or more than once for the
  same question. Every call costs money and interrupts the owner.

## How to call

1. Write **one** question the owner can answer by voice in under a minute. Offer options when you
   can ("Postgres or SQLite?"). Keep it under 500 characters.
2. Optionally add context of up to 800 characters: what you are doing and why you are blocked.
   Never include secrets, API keys, tokens, long code or file contents. The text is spoken aloud
   and stored by ElevenLabs.
3. Run the script from this skill's folder (the folder that contains this SKILL.md):

   ```bash
   node scripts/call-me.mjs ask "<question>" --context "<short background>"
   ```

   - The command waits up to 300 seconds by default: for the call to finish, or for the owner to
     open the notification and answer.
   - Run it with a shell timeout of at least 400 seconds. In Claude Code, set the Bash tool's
     `timeout` to 400000.
   - If your tool cannot wait that long, start the call with `--no-wait`. Then poll with
     `node scripts/call-me.mjs result --last --wait 100` until the status is not `pending`.
4. Read the output:
   - `status: answered`: act on `answer`. Check the transcript if the answer looks ambiguous.
   - `status: call_back_later`, `no_answer` or `failed`: stop and tell the user. Don't redial
     unless they ask.
   - `status: pending` (exit code 3): the call is still running, or the push notification hasn't
     been opened yet. Run
     `node scripts/call-me.mjs result --last --wait 120`.
5. Tell the user what you asked and what answer you got, then continue.

## If it is not configured

Exit code 1 with "call-me is not configured" means the owner has not run setup yet. Don't ask
for the API key in chat. Tell the user to run setup in their own terminal, following
`references/setup.md`:

```bash
node scripts/call-me.mjs setup --channel push                                  # free
node scripts/call-me.mjs setup --channel phone --to <+countrycode-mobile>      # Twilio
node scripts/call-me.mjs doctor
```

## Other commands

| Command | Purpose |
|---|---|
| `doctor` | Checks the key, agent, push topic and phone number. No call, no cost. |
| `test-push` | Sends a test push notification to the owner. |
| `voices [--library] [--search <text>]` | Lists voices for the agent, with plan limits. |
| `voices --country IN [--language hi] --library` | Lists voices from a country or in a language. |
| `set-voice "<name or id>" [--library]` | Changes the agent's voice. Only do this when the user asks. |
| `languages` / `set-language <code>` | Lists or changes the agent's language. Only do this when the user asks. |
| `show` | Shows the effective config with secrets masked. |
| `list-numbers` | Lists the phone numbers imported into ElevenLabs. |
| `ask "<q>" --dry-run` | Prints the request without calling. |
| `simulate "<q>" --reply "<answer>"` | Text-only test with a fake owner. No phone call. |

Exit codes: 0 answered · 1 error or not configured · 2 no answer or failed · 3 still in progress.
