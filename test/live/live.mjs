#!/usr/bin/env node
// Live checks against your real ElevenLabs account (uses your saved call-me config).
//   doctor   – free: validates key, number and agent
//   simulate – text-only conversation, no phone call (uses a few credits; endpoint may be retired)
//   push     – sends a REAL push notification and waits for you to answer in the browser (free)
//   call     – places a REAL phone call to your mobile; requires CALL_ME_LIVE=1
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'call-me', 'scripts', 'call-me.mjs');
const mode = process.argv[2];
const run = (args) => spawnSync(process.execPath, [CLI, ...args], { stdio: 'inherit' }).status;

let code;
if (mode === 'doctor') {
  code = run(['doctor']);
} else if (mode === 'simulate') {
  code = run(['simulate', 'Should I use Postgres or SQLite for the local cache?', '--reply', 'Use SQLite.']);
} else if (mode === 'push') {
  console.log('Sending a real push notification. Tap it on your phone and answer the agent.');
  code = run(['ask', '--via', 'push', 'This is a call-me push test. Please say yes, the test worked.', '--context', 'Live smoke test of the push channel.']);
  console.log(code === 0 ? '\nLIVE PUSH TEST PASSED' : `\nLIVE PUSH TEST DID NOT GET AN ANSWER (exit ${code})`);
} else if (mode === 'call') {
  if (process.env.CALL_ME_LIVE !== '1') {
    console.error('Refusing to place a real call. Re-run with CALL_ME_LIVE=1 npm run test:live:call');
    process.exit(1);
  }
  console.log('Placing a real test call. Trial Twilio account: press any key when the trial message plays.');
  code = run(['ask', '--via', 'phone', 'This is a call-me test. Please say yes, the test worked.', '--context', 'Live smoke test of the call-me skill.']);
  console.log(code === 0 ? '\nLIVE CALL TEST PASSED' : `\nLIVE CALL TEST DID NOT GET AN ANSWER (exit ${code})`);
} else {
  console.error('usage: node test/live/live.mjs doctor|simulate|push|call');
  code = 1;
}
process.exitCode = code;
