// Checks that the hub tells the extension when Claude sessions end and come back, which is how a closed session's
// window gets closed. Plays the extension against a hub and a peer server, without a browser.
// Run: node test/session-end.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { WebSocket } from 'ws';
import assert from 'node:assert/strict';

const PORT = 8890 + Math.floor(Math.random() * 100);

const start = async (id) => {
  const client = new Client({ name: 'session-end', version: '0' });
  await client.connect(new StdioClientTransport({
    command: 'node',
    args: ['server/index.js'],
    env: { ...process.env, ZEN_CLAUDE_PORT: String(PORT), ZEN_CLAUDE_AGENT_ZEN: '0', CLAUDE_CODE_SESSION_ID: id },
  }));
  return client;
};

const messages = [];
const waitFor = async (type, id) => {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const i = messages.findIndex((m) => m.type === type && m.sessions.includes(id));
    if (i !== -1) return messages.splice(i, 1)[0];
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`no ${type} for ${id}; got ${JSON.stringify(messages)}`);
};

const hub = await start('session-hub');
await new Promise((r) => setTimeout(r, 500));
const peer = await start('session-peer');
await new Promise((r) => setTimeout(r, 500));

const extension = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin: 'moz-extension://test' });
await new Promise((r) => extension.once('open', r));
extension.on('message', (data) => {
  const msg = JSON.parse(data);
  if (msg.type) messages.push(msg);
});
extension.send(JSON.stringify({ type: 'hello', version: 'test', role: 'user' }));

// On connecting, the extension hears of every session the hub knows.
const alive = await waitFor('sessionsAlive', 'session-hub');
assert.ok(alive.sessions.includes('session-peer'));

// A peer's session closes, then is resumed.
await peer.close();
await waitFor('sessionsEnded', 'session-peer');
const resumed = await start('session-peer');
await waitFor('sessionsAlive', 'session-peer');

// The hub's own session closes.
await hub.close();
await waitFor('sessionsEnded', 'session-hub');

await resumed.close();
extension.close();
console.log('session-end: ok');
