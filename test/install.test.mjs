import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL_SRC, cursorRulePath, install, skillDir } from '../install.mjs';
import { tempDir } from './helpers.mjs';

function frontmatter(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(m, 'SKILL.md must start with YAML frontmatter');
  return Object.fromEntries(
    m[1].split('\n').filter((l) => /^\w[\w-]*:/.test(l)).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]),
  );
}

test('source SKILL.md meets the Agent Skills format (Claude Code + Codex)', () => {
  const fm = frontmatter(fs.readFileSync(path.join(SKILL_SRC, 'SKILL.md'), 'utf8'));
  assert.equal(fm.name, 'call-me');
  assert.equal(path.basename(SKILL_SRC), fm.name, 'folder name must match name');
  assert.ok(fm.description.length > 50 && fm.description.length <= 1024);
  assert.match(fm.description, /ONLY when the user explicitly names call-me/);
  assert.equal(fm['disable-model-invocation'], undefined, 'must stay model-invocable so prose mentions work');
  assert.ok(fs.existsSync(path.join(SKILL_SRC, 'agents', 'openai.yaml')));
  assert.ok(fs.existsSync(path.join(SKILL_SRC, 'references', 'setup.md')));
});

test('project install writes the skill for all three tools plus a Cursor rule', () => {
  const root = tempDir();
  install({ scope: 'project', root });
  for (const tool of ['claude', 'codex', 'cursor']) {
    const dir = skillDir(tool, 'project', root);
    const md = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
    const script = path.join(dir, 'scripts', 'call-me.mjs');
    assert.ok(md.includes(`node "${script}"`), `${tool}: SKILL.md should use the absolute script path`);
    assert.doesNotMatch(md, /node scripts\/call-me\.mjs/);
    assert.ok(fs.statSync(script).mode & 0o100, 'script is executable');
  }
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/call-me/SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, '.agents/skills/call-me/agents/openai.yaml')));
  const rule = fs.readFileSync(cursorRulePath(root), 'utf8');
  assert.match(rule, /alwaysApply: false/);
  assert.match(rule, /description: Use ONLY when the user explicitly mentions call-me/);
  assert.ok(rule.includes(path.join(root, '.cursor/skills/call-me/scripts/call-me.mjs')));
});

test('install --tools limits the targets and uninstall removes them', () => {
  const root = tempDir();
  install({ scope: 'project', root, tools: ['codex'] });
  assert.ok(fs.existsSync(skillDir('codex', 'project', root)));
  assert.ok(!fs.existsSync(skillDir('claude', 'project', root)));
  install({ scope: 'project', root, tools: ['codex'], uninstall: true });
  assert.ok(!fs.existsSync(skillDir('codex', 'project', root)));
});

test('--link symlinks to the source folder', () => {
  const root = tempDir();
  install({ scope: 'project', root, tools: ['claude'], link: true });
  assert.equal(fs.realpathSync(skillDir('claude', 'project', root)), fs.realpathSync(SKILL_SRC));
});

test('unknown tool is rejected', () => {
  assert.throws(() => install({ scope: 'project', root: tempDir(), tools: ['vim'] }), /Unknown tool/);
});
