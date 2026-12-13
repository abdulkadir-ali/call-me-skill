#!/usr/bin/env node
// Install the call-me skill for Claude Code, Codex and Cursor.
//   node install.mjs                                  # all tools, user scope (every project)
//   node install.mjs --scope project --project ~/code/app --tools claude,cursor
//   node install.mjs --uninstall
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SKILL_SRC = path.join(HERE, 'skills', 'call-me');
export const SKILL_NAME = 'call-me';
export const TOOLS = ['claude', 'codex', 'cursor'];

/** Skill folder each tool reads. */
export function skillDir(tool, scope, root) {
  const base = scope === 'user' ? os.homedir() : root;
  const sub = { claude: '.claude/skills', codex: '.agents/skills', cursor: '.cursor/skills' }[tool];
  return path.join(base, sub, SKILL_NAME);
}

export function cursorRulePath(root) {
  return path.join(root, '.cursor', 'rules', `${SKILL_NAME}.mdc`);
}

export function cursorRule(scriptPath) {
  return `---
description: Use ONLY when the user explicitly mentions call-me (e.g. "@call-me", "use call-me", "call me if you need my input") to reach the project owner by voice (a push notification that opens a voice chat, or a phone call) and get their spoken answer. Never use it otherwise.
alwaysApply: false
---

# call-me

The user mentioned call-me, so you may reach the project owner by voice when you need their
input. It uses the owner's default channel: a free push notification that opens a voice chat, or
a Twilio phone call. Add \`--via phone\` or \`--via push\` only if the user asks for that
channel.

1. Write one short question they can answer by voice. Offer options when possible. Add short
   context, and never include secrets or code.
2. Run it in the terminal. It waits up to 5 minutes, so allow a long timeout:
   \`node "${scriptPath}" ask "<question>" --context "<short background>"\`
3. Read the output:
   - \`status: answered\`: use \`answer\`.
   - \`pending\`: run \`node "${scriptPath}" result --last --wait 120\`.
   - Anything else: tell the user and don't redial.
4. Tell the user what you asked and the answer.

If it says "not configured", ask the user to run setup in their own terminal (see the setup.md
next to the script). Never ask for the API key in chat.
`;
}

/** Copy the skill and point SKILL.md at the installed script's absolute path. */
function installSkill(dest, link) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (link) {
    fs.symlinkSync(SKILL_SRC, dest, 'dir');
    return path.join(SKILL_SRC, 'scripts', 'call-me.mjs');
  }
  fs.cpSync(SKILL_SRC, dest, { recursive: true });
  const script = path.join(dest, 'scripts', 'call-me.mjs');
  const md = path.join(dest, 'SKILL.md');
  fs.writeFileSync(md, fs.readFileSync(md, 'utf8').replaceAll('node scripts/call-me.mjs', `node "${script}"`));
  fs.chmodSync(script, 0o755);
  return script;
}

export function install({ tools = TOOLS, scope = 'user', root = process.cwd(), link = false, uninstall = false }) {
  const done = [];
  for (const tool of tools) {
    if (!TOOLS.includes(tool)) throw new Error(`Unknown tool "${tool}". Use: ${TOOLS.join(', ')}`);
    const dest = skillDir(tool, scope, root);
    if (uninstall) {
      fs.rmSync(dest, { recursive: true, force: true });
      done.push(`removed ${dest}`);
    } else {
      const script = installSkill(dest, link);
      done.push(`${tool}: ${dest}`);
      if (tool === 'cursor' && scope === 'project') {
        const rule = cursorRulePath(root);
        fs.mkdirSync(path.dirname(rule), { recursive: true });
        fs.writeFileSync(rule, cursorRule(script));
        done.push(`cursor rule: ${rule}`);
      }
    }
    if (uninstall && tool === 'cursor' && scope === 'project') {
      fs.rmSync(cursorRulePath(root), { force: true });
    }
  }
  return done;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: o } = parseArgs({
    options: {
      tools: { type: 'string', default: TOOLS.join(',') },
      scope: { type: 'string', default: 'user' },
      project: { type: 'string', default: process.cwd() },
      link: { type: 'boolean', default: false },
      uninstall: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (o.help) {
    console.log('node install.mjs [--tools claude,codex,cursor] [--scope user|project] [--project <dir>] [--link] [--uninstall]');
  } else {
    if (!['user', 'project'].includes(o.scope)) throw new Error('--scope must be user or project');
    const tools = o.tools.split(',').map((t) => t.trim()).filter(Boolean);
    for (const line of install({ tools, scope: o.scope, root: path.resolve(o.project), link: o.link, uninstall: o.uninstall })) {
      console.log(`✓ ${line}`);
    }
    if (!o.uninstall) {
      console.log('\nNext: configure it (once per machine):');
      console.log(`  node "${path.join(SKILL_SRC, 'scripts', 'call-me.mjs')}" setup --api-key <key> --to <+E164 mobile>`);
      console.log('  Twilio/ElevenLabs walkthrough: skills/call-me/references/setup.md');
      if (tools.includes('cursor') && o.scope === 'user') {
        console.log('  Cursor: user-scope rules live in Cursor Settings → Rules; use --scope project to also get a .cursor/rules file.');
      }
    }
  }
}
