import 'fake-indexeddb/auto';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Collection, Database, DocID } from '@couchbase/lite-js';
import { indexedDB, IDBKeyRange } from 'fake-indexeddb';
import { ProjectCatalog, ProjectSession, projectDatabaseName, CATALOG_DATABASE, ProjectConflictError } from './project-store';
import { blankProject, captureCanvas } from './canvas-project';
import { db } from './db';
import { readProject } from './project';
import { parseProjectArchive } from './project-archive';
import { defaultSheet } from './sheet';
import { newSidebar } from './sheet-sidebar';
import { defaultDrawingStyle } from './drawing-style';
import { compareVersions } from './version-diff';

Database.useIndexedDB(indexedDB, IDBKeyRange);
const sessions: ProjectSession[] = [];
const catalogs: ProjectCatalog[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(sessions.splice(0).map(session => session.close()));
  catalogs.splice(0).forEach(catalog => catalog.close());
  db.close();
  for (const entry of await indexedDB.databases()) if (entry.name) await Database.delete(entry.name);
});
async function setup() { const catalog = await ProjectCatalog.open(); catalogs.push(catalog); return catalog; }
async function create(catalog: ProjectCatalog, name = 'Room A') {
  const session = await catalog.create(name, blankProject()); sessions.push(session); return session;
}

describe('real Couchbase Lite project storage', () => {
  test('round-trips an independent project archive with embedded images and immutable earlier versions', async () => {
    const catalog = await setup();
    const original = await create(catalog, 'Source project');
    const project = blankProject();
    project.nodes.push({ id: 'image', type: 'image', position: { x: 20, y: 30 }, data: { src: 'data:image/png;base64,AQID' } });
    await original.checkpoint(project, 'With image');
    const version = (await original.versions())[0]!;
    project.nodes[0]!.position.x = 70;
    const archive = parseProjectArchive(JSON.stringify(await original.exportArchive(project)));
    const restored = await catalog.importArchive(archive);
    sessions.push(restored);
    expect(restored.entry.id).not.toBe(original.entry.id);
    expect((await restored.read()).nodes).toEqual(project.nodes);
    expect(await restored.versions()).toEqual(await original.versions());
    expect((await restored.readVersion(version.id)).nodes[0]).toMatchObject({
      position: { x: 20 }, data: { src: 'data:image/png;base64,AQID' },
    });
    await restored.removeVersions([version.id]);
    expect(await restored.versions()).toHaveLength(1);
    expect(await original.versions()).toHaveLength(2);
    await expect(restored.removeVersions((await restored.versions()).map(item => item.id))).rejects.toThrow('Keep at least one');
  });

  test('renaming and archiving catalog entries preserve the underlying project and can be reversed', async () => {
    const catalog = await setup();
    const project = await create(catalog);
    await catalog.rename(project.entry.id, ' Renovation ');
    await catalog.markEdited(project.entry.id, '2099-01-01T00:00:00.000Z');
    await catalog.setArchived(project.entry.id, true);
    expect(await catalog.list()).toMatchObject([{ id: project.entry.id, name: 'Renovation', archived: true, updatedAt: '2099-01-01T00:00:00.000Z' }]);
    await expect(catalog.activate(project.entry.id)).rejects.toThrow('Project not found');
    await catalog.setArchived(project.entry.id, false);
    await catalog.activate(project.entry.id);
    expect(await project.read()).toMatchObject({ nodes: [], edges: [] });
    expect((await catalog.list())[0]!.archived).toBeUndefined();
  });
  test('creates isolated databases and persists full project contents across reopen', async () => {
    const catalog = await setup();
    const a = await create(catalog), b = await create(catalog, 'Room B');
    const project = blankProject();
    project.nodes.push({ id: 'image', type: 'image', position: { x: 20, y: 30 }, data: { src: 'data:image/png;base64,AQID' } });
    project.room!.name = 'Auditorium';
    project.viewport = { id: 'viewport', x: 30, y: 10, zoom: 1.5 };
    await a.save(project);
    expect((await b.read()).nodes).toHaveLength(0);
    await a.close();
    const reopened = await ProjectSession.open(a.entry); sessions.push(reopened);
    expect(await reopened.read()).toEqual(project);
    expect((await indexedDB.databases()).map(item => item.name)).toEqual(expect.arrayContaining([CATALOG_DATABASE, projectDatabaseName(a.entry.id), projectDatabaseName(b.entry.id)]));
    expect(await catalog.list()).toHaveLength(2);
  });

  test('keeps named versions immutable and restores with a backup and a new revision', async () => {
    const session = await create(await setup());
    const first = blankProject(); first.room!.name = 'First';
    await session.checkpoint(first, 'Design A');
    const savedVersion = (await session.versions())[0]!;
    const edited = { ...first, room: { ...first.room!, name: 'Unsaved work' } };
    const restored = await session.restore(savedVersion.id, edited);
    expect(restored.room!.name).toBe('First');
    const versions = await session.versions();
    expect(versions.map(item => [item.number, item.reason])).toEqual([[4, 'restore'], [3, 'before-restore'], [2, 'manual'], [1, 'initial']]);
    expect(versions[0]!.sourceVersion).toBe(savedVersion.id);
    const recovered = await session.restore(versions[1]!.id, restored);
    expect(recovered.room!.name).toBe('Unsaved work');
    expect((await session.versions()).find(item => item.id === savedVersion.id)).toEqual(savedVersion);
  });

  test('restores an older sheet sidebar with its stable drawing IDs and older free canvas files', async () => {
    const session = await create(await setup());
    const project = blankProject();
    project.nodes.push({ id: 'legacy-block', type: 'titleblock', position: { x: 12, y: 10 }, data: { title: 'Free-standing' } });
    const original = (await session.versions())[0]!;
    project.settings.sheet = { ...defaultSheet, sidebar: 60, sidebarContent: newSidebar({ drawingNumber: 'AV-11' }) };
    await session.checkpoint(project, 'Sheet setup');
    const issued = (await session.versions())[0]!;
    const draft = structuredClone(project);
    draft.settings.sheet!.sidebarContent!.title.drawingNumber = 'AV-12';
    await session.save(draft);
    expect((await session.read()).settings.sheet).toEqual(draft.settings.sheet);
    const restored = await session.restore(issued.id, draft);
    expect(restored.settings.sheet).toEqual(project.settings.sheet);
    expect(restored.nodes[0]!.id).toBe('legacy-block');
    expect((await session.restore(original.id, restored)).settings.sheet).toBeUndefined();
  });

  test('keeps network definitions and port assignments through save, reopen and version restore', async () => {
    const session = await create(await setup());
    const original = (await session.versions())[0]!;
    const project = blankProject();
    project.settings.networks = [{ id: 'audio', name: 'Audio', cidr: '192.0.2.0/24', vlan: 10 }];
    project.nodes.push({ id: 'dsp', type: 'database', position: { x: 1, y: 1 }, data: { ports: [
      { id: 'lan-a', label: 'Audio', dir: 'both', signal: 'network', assignment: { networkId: 'audio', addressMode: 'static', address: '192.0.2.4' } },
      { id: 'lan-b', label: 'Control', dir: 'both', signal: 'network', assignment: { addressMode: 'dhcp' } },
    ] } });
    await session.checkpoint(project, 'First network plan');
    const version = (await session.versions())[0]!;
    const revised = structuredClone(project);
    revised.settings.networks![0]!.vlan = 20;
    await session.save(revised);
    await session.close();
    const reopened = await ProjectSession.open(session.entry); sessions.push(reopened);
    expect((await reopened.read()).settings.networks).toEqual(revised.settings.networks);
    const restored = await reopened.restore(version.id, revised);
    expect(restored.settings.networks).toEqual(project.settings.networks);
    expect(restored.nodes).toEqual(project.nodes);
    expect((await reopened.restore(original.id, restored)).settings.networks).toBeUndefined();
  });

  test('restores project drawing style independently of the two stable endpoints and manual cable route', async () => {
    const catalog = await setup();
    const legacy = blankProject();
    for (const [id, dir, x] of [['a', 'out', 20], ['b', 'in', 360]] as const) {
      legacy.nodes.push({ id, type: 'database', position: { x, y: 30 }, data: {
        tag: id.toUpperCase(), ports: [{ id: 'p1', label: 'LAN', dir }],
      } });
    }
    legacy.edges.push({ id: 'net1', source: 'a', sourceHandle: 'p1',
      target: 'b', targetHandle: 'p1', label: 'NET-1', midX: 320, midY: 65 });
    const session = await catalog.create('Drawing style', legacy);
    sessions.push(session);
    const original = (await session.versions())[0]!;
    const styled = structuredClone(legacy);
    styled.settings.drawingStyle = { ...defaultDrawingStyle(), gridSize: 12, jumpMode: 'off', strokeWidth: 4 };
    await session.checkpoint(styled, 'Configured style');
    const checkpoint = (await session.versions())[0]!;
    expect(await session.read()).toMatchObject({ settings: styled.settings, nodes: legacy.nodes, edges: legacy.edges });
    expect(compareVersions(legacy, styled)).toMatchObject([{
      kind: 'settings', fields: [{ key: 'drawingStyle', after: styled.settings.drawingStyle }],
    }]);
    const old = await session.restore(original.id, styled);
    expect(old.settings.drawingStyle).toBeUndefined();
    const restored = await session.restore(checkpoint.id, old);
    expect(restored.settings.drawingStyle).toEqual(styled.settings.drawingStyle);
    expect(restored.nodes).toEqual(legacy.nodes);
    expect(restored.edges).toEqual(legacy.edges);
  });

  test('serializes autosaves, captures input immediately and rejects stale sessions', async () => {
    const session = await create(await setup());
    const stale = await ProjectSession.open(session.entry); sessions.push(stale);
    const first = blankProject(), second = blankProject();
    first.room!.name = 'A'; second.room!.name = 'B';
    const saving = session.save(first);
    first.room!.name = 'Changed after submission';
    await saving;
    expect((await session.read()).room!.name).toBe('A');
    await Promise.all([session.save(first), session.save(second)]);
    expect((await session.read()).room!.name).toBe('B');
    await expect(stale.save(blankProject())).rejects.toBeInstanceOf(ProjectConflictError);
    await expect(stale.checkpoint(blankProject(), 'stale')).rejects.toBeInstanceOf(ProjectConflictError);
    expect(await session.versions()).toHaveLength(1);
  });

  test('competing version transactions do not leave orphan versions', async () => {
    const a = await create(await setup());
    const b = await ProjectSession.open(a.entry); sessions.push(b);
    const results = await Promise.allSettled([a.checkpoint(blankProject(), 'A'), b.checkpoint(blankProject(), 'B')]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await a.versions()).toHaveLength(2);
  });

  test('a failed restore leaves the head and version history intact and can be retried', async () => {
    const session = await create(await setup());
    const original = await session.read();
    const target = (await session.versions())[0]!;
    const changed = blankProject(); changed.room!.name = 'Keep this';
    const failure = vi.spyOn(Collection.prototype, 'updateMultiple').mockRejectedValueOnce(new DOMException('Disk full', 'QuotaExceededError'));
    await expect(session.restore(target.id, changed)).rejects.toThrow('Disk full');
    failure.mockRestore();
    expect(await session.read()).toEqual(original);
    expect(await session.versions()).toHaveLength(1);
    await session.restore(target.id, changed);
    expect(await session.versions()).toHaveLength(3);
  });

  test('rejects invalid new projects without registering them or switching the active ID', async () => {
    const catalog = await setup();
    const original = await create(catalog, 'Working drawing');
    const bad = blankProject();
    bad.edges.push({ id: 'invalid', source: 'gone', target: 'gone' });
    await expect(catalog.create('Malformed import', bad)).rejects.toThrow(/edges\[0\].source/);
    expect(await catalog.activeId()).toBe(original.entry.id);
    expect(await catalog.list()).toEqual([original.entry]);
    expect(await original.read()).toMatchObject({ nodes: [], edges: [] });
  });

  test('keeps unreadable active data exportable after switching away', async () => {
    const catalog = await setup();
    const good = await create(catalog, 'Working drawing');
    const bad = await create(catalog, 'Unreadable drawing');
    await bad.close();

    // Simulate an unreadable current head. Real version-1 migrations are covered
    // separately in project-asset-storage.test.ts.
    const raw = '{ "kind":"av-schematic", "version":1, "nodes":[null], "edges":[] }';
    const database = await Database.open<{ documents: { kind: string; payload: string; encoding: string } }>({
      name: projectDatabaseName(bad.entry.id), version: 2, collections: { documents: { indexes: ['kind'] } },
    });
    const docs = database.collections.documents;
    const head = (await docs.getDocument(DocID('asset-head-v1')))!;
    head.payload = raw;
    head.encoding = 'original-json';
    await docs.save(head);
    database.close();

    const active = await catalog.initialize(readProject, 'Recovered');
    sessions.push(active);
    await expect(active.read()).rejects.toThrow(/nodes\[0\]/);
    expect(await active.readRaw()).toBe(raw);
    expect(await catalog.activeId()).toBe(bad.entry.id);
    const reopenedGood = await ProjectSession.open(good.entry);
    sessions.push(reopenedGood);
    await reopenedGood.read();
    await catalog.activate(good.entry.id);
    expect(await catalog.activeId()).toBe(good.entry.id);
    expect(await active.readRaw()).toBe(raw);
    expect(await catalog.list()).toContainEqual(bad.entry);
  });

  test('copies the legacy database once without modifying it', async () => {
    await db.open();
    const legacy = { id: 'old', type: 'text' as const, position: { x: 3, y: 5 }, data: { text: 'Do not lose me' } };
    await db.nodes.put(legacy);
    await db.viewport.put({ id: 'viewport', x: 4, y: 6, zoom: 0.7 });
    const catalog = await setup();
    const migrated = await catalog.initialize(readProject, 'Recovered'); sessions.push(migrated);
    expect((await migrated.read()).nodes).toEqual([legacy]);
    expect((await migrated.read()).viewport?.zoom).toBe(0.7);
    expect(await db.nodes.get('old')).toEqual(legacy);
    await migrated.save(blankProject());
    await migrated.close();
    const neverReadLegacy = vi.fn(readProject);
    const reopened = await catalog.initialize(neverReadLegacy, 'Recovered'); sessions.push(reopened);
    expect(neverReadLegacy).not.toHaveBeenCalled();
    expect((await reopened.read()).nodes).toEqual([]);
    expect(await db.nodes.get('old')).toEqual(legacy);
  });

  test('concurrent first launches converge on one migrated project', async () => {
    const a = await setup(), b = await setup();
    const migrated = await Promise.all([
      a.initialize(async () => blankProject(), 'Recovered'),
      b.initialize(async () => blankProject(), 'Recovered'),
    ]);
    sessions.push(...migrated);
    expect(migrated[0]!.entry.id).toBe(migrated[1]!.entry.id);
    expect(await a.list()).toHaveLength(1);
    expect(await migrated[0]!.versions()).toHaveLength(1);
  });

  test('failed migration catalog write recovers the already copied project on retry', async () => {
    const catalog = await setup();
    const source = blankProject(); source.room!.name = 'Original source';
    const failure = vi.spyOn(Collection.prototype, 'save').mockRejectedValueOnce(new DOMException('Disk full', 'QuotaExceededError'));
    await expect(catalog.initialize(async () => source, 'Recovered')).rejects.toThrow('Disk full');
    failure.mockRestore();
    const retried = await catalog.initialize(async () => blankProject(), 'Recovered'); sessions.push(retried);
    expect((await retried.read()).room!.name).toBe('Original source');
    expect(await catalog.list()).toHaveLength(1);
    expect(await retried.versions()).toHaveLength(1);
  });

  test('canvas snapshots preserve strokes, ports, cables, room and settings without editor flags', () => {
    const base = blankProject();
    const snapshot = captureCanvas([
      { id: 'dsp', type: 'database', position: { x: 1, y: 2 }, data: { tag: 'DSP', ports: [{ id: 'p1', label: 'Input' }], autoFocus: true } },
      { id: 'stroke', type: 'drawing', position: { x: 10, y: 20 }, data: { points: [{ x: 1, y: 2 }], color: '#000000', strokeWidth: 2 } },
    ], [{ id: 'edge', source: 'dsp', target: 'tv', data: { label: 'A-01', midX: 5 } }], base.settings, base.signals!, base.room!, [], { x: 1, y: 2, zoom: 1 });
    expect(snapshot.nodes[0]!.data.autoFocus).toBeUndefined();
    expect(snapshot.nodes[0]!.data.ports).toHaveLength(1);
    expect(snapshot.drawings[0]!.points).toEqual([{ x: 11, y: 22 }]);
    expect(snapshot.edges[0]!.label).toBe('A-01');
    expect(snapshot.room).toEqual(base.room);
  });
});

import { deviceDefinition, instantiateDevice } from './reusable-library';
import { orientConnection } from './port-connection';
import { createDocumentHistory } from './history';
import { parseProject } from './project';
import { checkDrawing } from './drawing-checks';

test('one physical jack supports either cable end and isolates instance settings through history', async () => {
  const legacy = parseProject(JSON.stringify({ ...blankProject(), nodes: [
    { id: 'source', type: 'database', position: { x: 0, y: 0 }, data: { ports: [{ id: 'p', label: 'LAN', dir: 'out' }] } },
  ] }));
  expect(legacy.nodes[0]?.data.ports[0].id).toBe('p');
  const definition = deviceDefinition({
    tag: 'SW', name: 'Switch', manufacturer: 'Example', model: '48',
    ports: [{ id: 'p', dir: 'both', label: 'LAN', connector: 'RJ45', signal: 'network',
      capabilities: { protocols: ['Dante'], speedMbps: 1000, power: { role: 'source', watts: 30 } },
      assignment: { address: '10.0.0.5' } }],
  }, []);
  if (definition.kind !== 'device') throw Error();
  expect(definition.device.ports[0]).not.toHaveProperty('assignment');
  const project = blankProject();
  project.nodes = ['A', 'B'].map((id, i) => {
    const data = instantiateDevice(definition.device, id, () => id);
    data.ports[0]!.assignment = { address: '10.0.0.' + (i + 1) };
    return { id, type: 'database', position: { x: i * 400, y: 0 }, data };
  });
  const first = project.nodes[0]!.data;
  expect(instantiateDevice(definition.device, 'A', () => 'new', first.ports).ports).toEqual(first.ports);
  for (const [source, target] of [['A', 'B'], ['B', 'A']] as const) {
    const link = { source, target, sourceHandle: source, targetHandle: target };
    expect(orientConnection(link, id => project.nodes.find(n => n.id === id))).toEqual(link);
    project.edges = [{ ...link, id: 'wire' }];
    expect(parseProject(JSON.stringify(project)).nodes).toEqual(project.nodes);
    expect(checkDrawing(project.nodes, project.edges, []).some(f => f.severity === 'error')).toBe(false);
  }
  const snapshot = () => structuredClone({ schematic: { nodes: project.nodes, edges: project.edges,
    signals: project.signals!, grid: project.settings! }, room: { room: project.room!, items: [] } });
  const history = createDocumentHistory();
  history.record(snapshot());
  const session = await create(await setup());
  await session.checkpoint(project, 'Patched');
  first.ports[0].assignment.address = '10.0.0.8';
  const previous = history.undo('schematic', snapshot())!;
  const restored = await session.restore((await session.versions())[0]!.id, project);
  expect(restored.nodes).toEqual(previous.nodes);
  expect(restored.nodes.map(n => n.data.ports[0].assignment.address)).toEqual(['10.0.0.1', '10.0.0.2']);
});
