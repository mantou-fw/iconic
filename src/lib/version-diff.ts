import { describeSheet, type Sheet } from './sheet';
import type { ProjectFile } from './project';
import type { ProjectSession } from './project-store';

type Entry = { kind: string; id: string; owner?: string; name: string; value: Record<string, unknown> };
export type Change = Omit<Entry, 'value'> & {
  action: 'Added' | 'Removed' | 'Changed' | 'Layout only';
  fields: { key: string; before?: unknown; after?: unknown }[];
};

function index(file: ProjectFile) {
  const result = new Map<string, Entry>();
  const put = (kind: string, id: string, name: string, value: Entry['value'], owner?: string) =>
    result.set(JSON.stringify([kind, owner, id]), { kind, id, name: name || id, value, owner });
  for (const node of file.nodes) {
    const { ports, items, src, ...fields } = node.data;
    const name = fields.tag || fields.name || fields.title || fields.label || node.id;
    put('node', node.id, name, { ...fields, type: node.type, position: node.position,
      width: node.width, height: node.height, parentId: node.parentId, src });
    if (node.type === 'database') for (const [order, port] of (ports ?? []).entries()) {
      put('port', port.id, name + ' / ' + port.label, { ...port, order }, node.id);
    }
    if (node.type === 'rack') for (const bay of items ?? []) {
      put('bay', bay.id, name + ' / ' + bay.label, bay, node.id);
    }
  }
  for (const e of file.edges) put('cable', e.id, e.label || e.id, { ...e });
  for (const item of file.roomItems ?? []) put('room-item', item.id, item.label, { ...item });
  for (const d of file.drawings) put('drawing', d.id, d.id, { ...d });
  for (const s of file.signals ?? []) put('signal', s.key, s.label, { ...s });
  if (file.room) put('room', 'room', file.room.name, { ...file.room });
  put('settings', 'tools', 'Tools', { ...file.settings });
  return result;
}

const layout = new Set(['position', 'parentId', 'width', 'height', 'midX', 'midY', 'order', 'side']);
function display(key: string, value: unknown) {
  if (key === 'sheet' && value && typeof value === 'object') return describeSheet(value as Sheet);
  if (key === 'src' && typeof value === 'string') return { imageBytesOmitted: true, length: value.length };
  return value;
}
export function compareVersions(from: ProjectFile, to: ProjectFile): Change[] {
  const a = index(from), b = index(to);
  const changes: Change[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const before = a.get(key), after = b.get(key);
    const { value, ...identity } = (after ?? before)!;
    const fields: Change['fields'] = [];
    for (const field of new Set([...Object.keys(before?.value ?? {}), ...Object.keys(after?.value ?? {})])) {
      const left = before?.value[field], right = after?.value[field];
      if (left === right || JSON.stringify(left) === JSON.stringify(right)) continue;
      fields.push({ key: field, before: display(field, left), after: display(field, right) });
    }
    if (!fields.length && before && after) continue;
    const moved = ['node','port','cable'].includes(identity.kind) && fields.every(f => layout.has(f.key));
    changes.push({ ...identity, fields, action: !before ? 'Added' : !after ? 'Removed' : moved ? 'Layout only' : 'Changed' });
  }
  return changes;
}

export async function compareStored(session: Pick<ProjectSession, 'versions' | 'readVersion'>,
  current: ProjectFile, from?: string, to?: string) {
  const versions = await session.versions();
  if (!from) return { versions };
  const read = (id: string) => {
    if (!versions.some(v => v.id === id)) throw new Error('Unknown version ID');
    return session.readVersion(id);
  };
  return { from, to: to ?? null, changes: compareVersions(await read(from), to ? await read(to) : current) };
}
