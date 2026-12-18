import { test, expect } from 'vitest';
import { blankProject } from './canvas-project';
import { compareStored, compareVersions } from './version-diff';

test('equal counts still show renames, port swaps, rack moves and layout-only changes', () => {
  const a = blankProject();
  a.nodes = [
    { id: 'sw', type: 'database', position: { x: 0, y: 0 }, data: { tag: 'SW1', ports: [{ id: 'a' }, { id: 'b' }] } },
    { id: 'rack', type: 'rack', position: { x: 10, y: 10 }, data: { items: [{ id: 'bay', label: 'DSP', u: 4 }] } },
  ];
  a.edges = ['a', 'b'].map(id => ({ id, source: 'sw', sourceHandle: id, target: id }));
  const b = structuredClone(a);
  b.nodes[0]!.data.tag = 'SW2';
  b.nodes[1]!.data.items[0].u = 7;
  b.nodes[1]!.position.y = 23;
  b.edges.reverse();
  b.edges[0]!.sourceHandle = 'a';
  b.edges[1]!.sourceHandle = 'b';
  const changes = compareVersions(a, b);
  expect(changes).toHaveLength(5);
  expect(changes.filter(c => c.kind === 'cable')).toHaveLength(2);
  expect(changes.find(c => c.id === 'sw')?.fields).toEqual([{ key: 'tag', before: 'SW1', after: 'SW2' }]);
  expect(changes.find(c => c.id === 'bay')?.fields).toEqual([{ key: 'u', before: 4, after: 7 }]);
  expect(changes.find(c => c.id === 'rack')?.action).toBe('Layout only');
});

test('version reads compare retained or working state without exposing images or restoring', async () => {
  const a = blankProject(), b = blankProject();
  b.nodes.push({ id: 'x', type: 'image', position: { x: 0, y: 0 }, data: { src: 'private image bytes' } });
  const session = {
    versions: async () => ['a','b'].map(id => ({ id, number: 1, label: id, createdAt: '', reason: 'manual' as const, sourceVersion: '' })),
    readVersion: async (id: string) => id === 'a' ? a : b,
  };
  expect((await compareStored(session, b, 'a')).changes?.[0]?.action).toBe('Added');
  const result = await compareStored(session, b, 'b', 'a');
  expect(result.changes?.[0]?.action).toBe('Removed');
  expect(JSON.stringify(result)).not.toContain('private image bytes');
  await expect(compareStored(session, b, 'missing')).rejects.toThrow();
});
