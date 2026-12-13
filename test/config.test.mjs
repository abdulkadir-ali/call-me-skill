import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, maskKey, maskNumber, missingForCall, saveConfig, validateNumber } from '../skills/call-me/scripts/lib/config.mjs';
import { tempDir } from './helpers.mjs';

test('reads the config file', () => {
  const dir = tempDir();
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ elevenlabsApiKey: 'sk_file', toNumber: '+15550000000', agentId: 'a', phoneNumberId: 'p' }));
  const cfg = loadConfig({ CALL_ME_CONFIG: file });
  assert.equal(cfg.apiKey, 'sk_file');
  assert.equal(cfg.toNumber, '+15550000000');
  assert.equal(cfg.timeoutSecs, 300);
  assert.equal(cfg.apiBase, 'https://api.elevenlabs.io');
});

test('environment variables override the file', () => {
  const dir = tempDir();
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ elevenlabsApiKey: 'sk_file', toNumber: '+15550000000' }));
  const cfg = loadConfig({
    CALL_ME_CONFIG: file,
    ELEVENLABS_API_KEY: 'sk_generic',
    CALL_ME_ELEVENLABS_API_KEY: 'sk_specific',
    CALL_ME_TO_NUMBER: '+441234567890',
    CALL_ME_TIMEOUT_SECS: '60',
  });
  assert.equal(cfg.apiKey, 'sk_specific');
  assert.equal(cfg.toNumber, '+441234567890');
  assert.equal(cfg.timeoutSecs, 60);
});

test('missing config file is not an error', () => {
  const cfg = loadConfig({ CALL_ME_CONFIG: path.join(tempDir(), 'nope.json') });
  assert.equal(cfg.channel, 'push', 'push (free) is the default channel');
  assert.deepEqual(missingForCall(cfg), ['ElevenLabs API key', 'agent id', 'ntfy push topic']);
  assert.deepEqual(missingForCall(cfg, 'phone'), ['ElevenLabs API key', 'agent id', 'owner mobile number', 'ElevenLabs phone number id']);
});

test('saveConfig writes a 0600 file', () => {
  const file = path.join(tempDir(), 'sub', 'config.json');
  saveConfig(file, { apiKey: 'sk_x', toNumber: '+15550000000', agentId: 'a', phoneNumberId: 'p', apiBase: 'https://api.elevenlabs.io', timeoutSecs: 300 });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    elevenlabsApiKey: 'sk_x', agentId: 'a', toNumber: '+15550000000', phoneNumberId: 'p',
  });
});

test('E.164 validation', () => {
  assert.equal(validateNumber('+919876543210'), '+919876543210');
  for (const bad of ['9876543210', '+91 98765 43210', '+0123456789', '', undefined]) {
    assert.throws(() => validateNumber(bad), /E\.164/);
  }
});

test('masking never reveals the full secret', () => {
  assert.equal(maskKey('sk_abcdefghijklmnop'), 'sk_a…mnop');
  assert.equal(maskKey('short'), '****');
  assert.equal(maskKey(''), '(not set)');
  assert.equal(maskNumber('+919876543210'), '+91…210');
});

test('a phone-only config file defaults to the phone channel', () => {
  const file = path.join(tempDir(), 'config.json');
  fs.writeFileSync(file, JSON.stringify({ elevenlabsApiKey: 'k', agentId: 'a', toNumber: '+15550000000', phoneNumberId: 'p' }));
  assert.equal(loadConfig({ CALL_ME_CONFIG: file }).channel, 'phone');
  assert.equal(loadConfig({ CALL_ME_CONFIG: file, CALL_ME_CHANNEL: 'push' }).channel, 'push');
});
