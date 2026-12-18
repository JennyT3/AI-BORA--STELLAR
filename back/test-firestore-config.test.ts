import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = join(__dirname, '..');

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

const EXPECTED_INDEXES = [
  'admin_notifications:read:ASCENDING,createdAt:DESCENDING',
  'clients:email:ASCENDING,response:ASCENDING',
  'clients:salesRepId:ASCENDING,createdAt:DESCENDING',
  'contacts:source:ASCENDING,createdAt:DESCENDING',
  'delegation_requests:status:ASCENDING,dataSolicitacao:DESCENDING',
  'email_records:clientId:ASCENDING,sentAt:DESCENDING',
  'invoices:clientId:ASCENDING,dataEmissao:DESCENDING',
  'payment_links:invoiceId:ASCENDING,createdAt:DESCENDING',
  'proposals:clientId:ASCENDING,createdAt:DESCENDING',
  'proposals:salesRepId:ASCENDING,createdAt:DESCENDING',
  'recurring_invoices:clientId:ASCENDING,dueDate:DESCENDING',
  'tasks:asignadaA:ASCENDING,createdAt:DESCENDING',
  'tasks:clientId:ASCENDING,createdAt:DESCENDING',
  'tasks:status:ASCENDING,createdAt:DESCENDING',
];

interface IndexDefinition {
  collectionGroup: string;
  queryScope: string;
  fields: Array<{ fieldPath: string; order: string }>;
}

test('root firebase.json points to the Firestore rules and indexes files', () => {
  const firebase = readJson<{ firestore?: { rules?: string; indexes?: string } }>(
    join(repoRoot, 'firebase.json'),
  );
  expect(firebase.firestore?.rules).toBe('back/firestore.rules');
  expect(firebase.firestore?.indexes).toBe('back/firestore.indexes.json');
  expect(existsSync(join(repoRoot, firebase.firestore!.rules!))).toBe(true);
  expect(existsSync(join(repoRoot, firebase.firestore!.indexes!))).toBe(true);
});

test('back/firestore.indexes.json has a valid modern shape and covers actual compound queries', () => {
  const doc = readJson<{ indexes: IndexDefinition[]; fieldOverrides: unknown[] }>(
    join(repoRoot, 'back/firestore.indexes.json'),
  );
  expect(Object.keys(doc).sort()).toEqual(['fieldOverrides', 'indexes']);
  expect(doc.fieldOverrides).toEqual([]);
  expect(Array.isArray(doc.indexes)).toBe(true);

  const seen = new Set<string>();
  const descriptors: string[] = [];
  for (const index of doc.indexes) {
    expect(index).toMatchObject({
      collectionGroup: expect.any(String),
      queryScope: 'COLLECTION',
    });
    expect(index.collectionGroup.length).toBeGreaterThan(0);
    expect(Array.isArray(index.fields)).toBe(true);
    expect(index.fields.length).toBeGreaterThanOrEqual(2);
    const paths = new Set<string>();
    for (const field of index.fields) {
      expect(typeof field.fieldPath).toBe('string');
      expect(field.fieldPath.length).toBeGreaterThan(0);
      expect(['ASCENDING', 'DESCENDING']).toContain(field.order);
      expect(paths.has(field.fieldPath)).toBe(false);
      paths.add(field.fieldPath);
    }
    const descriptor = `${index.collectionGroup}:${index.fields
      .map((field) => `${field.fieldPath}:${field.order}`)
      .join(',')}`;
    expect(seen.has(descriptor)).toBe(false);
    seen.add(descriptor);
    descriptors.push(descriptor);
    expect(descriptor.length).toBeGreaterThan(0);
  }

  expect(descriptors.sort()).toEqual([...EXPECTED_INDEXES].sort());
});
