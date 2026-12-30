import { afterEach, expect, test, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { registerImportTools } from '../mcp/import-tools.mjs';

const clients = [];
afterEach(async () => { await Promise.all(clients.splice(0).map(client => client.close())); });
const provenance = { sources: [{ label: 'datasheet.pdf p.2', excerpt: 'Two analogue inputs.' }], confidence: 'high', assumptions: [] };
const product = { tag: 'DSP-01', name: 'DSP', manufacturer: 'Example', model: 'EX-1', inputs: [{ label: 'In 1', connector: 'XLR-F', signal: 'audio' }, { label: 'In 2', connector: 'XLR-F', signal: 'audio' }], outputs: [], provenance };
async function connect(call) {
  const server = new McpServer({ name: 'import-test', version: '1' });
  registerImportTools(server, call);
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  clients.push(client);
  await server.connect(a);
  await client.connect(b);
  return client;
}

test('MCP extracts schema inputs, reads state first and preserves evidence in the command', async () => {
  const call = vi.fn(async command => ({ ok: true, detail: command }));
  const client = await connect(call);
  const reply = await client.callTool({ name: 'import_product', arguments: product });
  expect(reply.isError).not.toBe(true);
  expect(call.mock.calls.map(([command]) => command.type)).toEqual(['get_state', 'import_product']);
  expect(call.mock.calls[1][0]).toEqual({ type: 'import_product', ...product });
  call.mockClear();
  const invalid = await client.callTool({ name: 'import_product', arguments: { ...product, provenance: undefined } });
  expect(invalid.isError).toBe(true);
  expect(call).not.toHaveBeenCalled();
});

test('MCP advertises reviewed imports and forwards conflicting claims for approval', async () => {
  const draft = JSON.parse(readFileSync(new URL('../examples/datasheets/endpoint.json', import.meta.url), 'utf8'));
  const call = vi.fn(async command => ({
    ok: true, detail: command.type === 'import_product' ? { status: 'awaiting_review', importId: command.review.importId } : undefined,
  }));
  const client = await connect(call);
  const { tools } = await client.listTools();
  const tool = tools.find(candidate => candidate.name === 'import_product');
  expect(tool.inputSchema.properties.review.properties.ports).toBeDefined();
  const reply = await client.callTool({ name: 'import_product', arguments: draft });
  expect(reply.isError).not.toBe(true);
  expect(JSON.parse(reply.content[0].text).detail).toEqual({ status: 'awaiting_review', importId: draft.review.importId });
  expect(call.mock.calls.map(([command]) => command.type)).toEqual(['get_state', 'import_product']);
  expect(call.mock.calls[1][0].review).toEqual(draft.review);
});

test('MCP reads both states and sends one room command with safe defaults', async () => {
  const call = vi.fn(async () => ({ ok: true }));
  const client = await connect(call);
  const reply = await client.callTool({ name: 'import_room_layout', arguments: {
    importId: 'photo-1', room: { name: 'Room', width: 6, height: 3, depth: 5 },
    dimensionBasis: 'estimated', provenance: { ...provenance, assumptions: ['Scale estimated from a door'] },
    items: [{ kind: 'desk', label: 'Desk', position: { x: 3, y: 0.4, z: 2 }, size: { w: 2, h: 0.8, d: 1 }, mount: 'floor' }],
  } });
  expect(reply.isError).not.toBe(true);
  expect(call.mock.calls.map(([command]) => command.type)).toEqual(['get_state', 'get_room', 'import_room_layout']);
  expect(call.mock.calls[2][0]).toMatchObject({ mode: 'append', items: [{ rotation: 0 }] });
});

test('read failure prevents import and is reported as an MCP error', async () => {
  const call = vi.fn(async () => { throw new Error('No canvas connected'); });
  const client = await connect(call);
  const reply = await client.callTool({ name: 'import_product', arguments: product });
  expect(reply.isError).toBe(true);
  expect(call).toHaveBeenCalledTimes(1);
  expect(reply.content[0].text).toContain('No canvas connected');
});

test('real stdio server advertises project reads, non-destructive room defaults, sizes and both prompts', async () => {
  const client = new Client({ name: 'test', version: '1' });
  clients.push(client);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))] }));
  const { tools } = await client.listTools();
  expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['get_project_context', 'get_project_object', 'get_switch_schedule', 'list_devices', 'get_room']));
  expect(tools.find(tool => tool.name === 'get_switch_schedule').annotations.readOnlyHint).toBe(true);
  const room = tools.find(tool => tool.name === 'build_room');
  expect(room.inputSchema.properties.clearFirst.default).toBe(false);
  expect(room.inputSchema.properties.items.items.properties.size).toBeDefined();
  expect((await client.listPrompts()).prompts.map(prompt => prompt.name)).toEqual(['product_from_datasheet', 'room_from_image']);
  const prompt = await client.getPrompt({ name: 'room_from_image', arguments: { image: 'photo.jpg' } });
  expect(prompt.messages[0].content.text).toContain('Never claim a photo provides exact measurements');
});

test('project reads preserve exact IDs across stdio and return the canvas result', async () => {
  const commands = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { command } = JSON.parse(body);
    commands.push(command);
    res.setHeader('Content-Type', 'application/json');
    const detail = command.type === 'get_project_context'
      ? { version: 1, nodes: [], cables: [], room: { items: [] } }
      : command.type === 'get_switch_schedule' ? { switches: [{ deviceId: 'SW', ports: [{ portId: 'P1', status: 'spare' }] }] }
      : { version: 1, kind: command.kind, id: command.id, found: false, object: null };
    res.end(JSON.stringify({ type: 'ack', ok: true, detail }));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const client = new Client({ name: 'project-read-test', version: '1' });
    clients.push(client);
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))],
      env: { AV_CANVAS_URL: `http://127.0.0.1:${server.address().port}` },
    }));
    const summary = await client.callTool({ name: 'get_project_context', arguments: {} });
    expect(JSON.parse(summary.content[0].text)).toMatchObject({ version: 1, nodes: [] });
    const missing = await client.callTool({ name: 'get_project_object', arguments: { kind: 'node', id: ' exact ID ' } });
    expect(JSON.parse(missing.content[0].text)).toMatchObject({ id: ' exact ID ', found: false, object: null });
    const network = await client.callTool({ name: 'get_switch_schedule', arguments: {} });
    expect(JSON.parse(network.content[0].text)).toEqual({ switches: [{ deviceId: 'SW', ports: [{ portId: 'P1', status: 'spare' }] }] });
    await client.callTool({ name: 'compare_versions', arguments: { from: 'a', to: 'b' } });
    expect(commands.pop()).toEqual({ type: 'compare_versions', from: 'a', to: 'b' });
    expect(commands).toEqual([{ type: 'get_project_context' }, { type: 'get_project_object', kind: 'node', id: ' exact ID ' }, { type: 'get_switch_schedule' }]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('connection checker forwards a custom canvas URL into its MCP child', async () => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ type: 'state', devices: [], cables: [] }));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../scripts/mcp-check.mjs', import.meta.url))], {
      env: { ...process.env, AV_CANVAS_URL: `http://127.0.0.1:${server.address().port}` }, timeout: 10000,
    });
    expect(stdout).toContain('Connected: 0 devices, 0 cables');
    expect(requests).toEqual([{ action: 'command', command: { type: 'get_state' } }]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('tracked MCP builders forward a reusable execution key and preserve the batch outcome', async () => {
  const scope = randomUUID();
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    requests.push(request);
    res.setHeader('Content-Type', 'application/json');
    if (request.action === 'execution-context') { res.end(JSON.stringify({ scope })); return; }
    res.end(JSON.stringify({ scope, id: request.id, state: 'pending', steps: [{ index: 0, state: 'pending' }] }));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const client = new Client({ name: 'execution-test', version: '1' });
    clients.push(client);
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))],
      env: { AV_CANVAS_URL: `http://127.0.0.1:${server.address().port}` },
    }));
    const context = await client.callTool({ name: 'get_canvas_execution_context', arguments: {} });
    const execution = JSON.parse(context.content[0].text);
    expect(execution).toMatchObject({ scope, id: expect.stringMatching(/^\d{13}-/) });
    const build = await client.callTool({ name: 'build_room', arguments: { items: [], name: 'Plan', execution } });
    expect(JSON.parse(build.content[0].text)).toMatchObject({ id: execution.id, state: 'pending' });
    await client.callTool({ name: 'get_canvas_execution_status', arguments: execution });
    expect(requests).toEqual([
      { action: 'execution-context' },
      { action: 'execute', ...execution, commands: [{ type: 'set_room', name: 'Plan', clearItems: false }] },
      { action: 'execution-status', ...execution },
    ]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
