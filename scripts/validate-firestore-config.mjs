#!/usr/bin/env node
/**
 * Validates root firebase.json and back/firestore.indexes.json.
 *
 * Usage: node scripts/validate-firestore-config.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

function fail(message) {
  errors.push(message);
}

function readJson(relativePath) {
  const fullPath = resolve(root, relativePath);
  if (!existsSync(fullPath)) {
    fail(`${relativePath}: file not found`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(fullPath, 'utf8'));
  } catch (error) {
    fail(`${relativePath}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
    return null;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const firebase = readJson('firebase.json');
if (firebase) {
  if (!isPlainObject(firebase)) {
    fail('firebase.json: root must be a JSON object');
  } else {
    if (!isPlainObject(firebase.firestore)) {
      fail('firebase.json: missing firestore object');
    } else {
      if (firebase.firestore.rules !== 'back/firestore.rules') {
        fail('firebase.json: firestore.rules must be "back/firestore.rules"');
      }
      if (firebase.firestore.indexes !== 'back/firestore.indexes.json') {
        fail('firebase.json: firestore.indexes must be "back/firestore.indexes.json"');
      }
      for (const [key, value] of [['rules', firebase.firestore.rules], ['indexes', firebase.firestore.indexes]]) {
        if (typeof value === 'string' && !existsSync(resolve(root, value))) {
          fail(`firebase.json: firestore.${key} target "${value}" does not exist`);
        }
      }
    }
    if (!isPlainObject(firebase.emulators?.firestore)) {
      fail('firebase.json: missing emulators.firestore configuration');
    }
  }
}

const indexesDoc = readJson('back/firestore.indexes.json');
if (indexesDoc) {
  if (!isPlainObject(indexesDoc)) {
    fail('back/firestore.indexes.json: root must be a JSON object');
  } else {
    const keys = Object.keys(indexesDoc).sort();
    if (keys.join(',') !== 'fieldOverrides,indexes') {
      fail('back/firestore.indexes.json: root keys must be exactly "indexes" and "fieldOverrides"');
    }
    if (!Array.isArray(indexesDoc.indexes)) {
      fail('back/firestore.indexes.json: "indexes" must be an array');
    }
    if (!Array.isArray(indexesDoc.fieldOverrides)) {
      fail('back/firestore.indexes.json: "fieldOverrides" must be an array');
    }
    if (Array.isArray(indexesDoc.indexes)) {
      const seen = new Set();
      indexesDoc.indexes.forEach((index, position) => {
        const label = `indexes[${position}]`;
        if (!isPlainObject(index)) {
          fail(`${label}: must be an object`);
          return;
        }
        const allowedKeys = new Set(['collectionGroup', 'queryScope', 'fields']);
        for (const key of Object.keys(index)) {
          if (!allowedKeys.has(key)) fail(`${label}: unexpected key "${key}"`);
        }
        if (typeof index.collectionGroup !== 'string' || index.collectionGroup.length === 0) {
          fail(`${label}: collectionGroup must be a non-empty string`);
        }
        if (!['COLLECTION', 'COLLECTION_GROUP'].includes(index.queryScope)) {
          fail(`${label}: queryScope must be COLLECTION or COLLECTION_GROUP`);
        }
        if (!Array.isArray(index.fields) || index.fields.length < 2) {
          fail(`${label}: fields must be an array with at least two composite fields`);
          return;
        }
        const fieldPaths = new Set();
        const descriptors = [];
        index.fields.forEach((field, fieldPosition) => {
          const fieldLabel = `${label}.fields[${fieldPosition}]`;
          if (!isPlainObject(field)) {
            fail(`${fieldLabel}: must be an object`);
            return;
          }
          if (typeof field.fieldPath !== 'string' || field.fieldPath.length === 0) {
            fail(`${fieldLabel}: fieldPath must be a non-empty string`);
          }
          if (!['ASCENDING', 'DESCENDING'].includes(field.order)) {
            fail(`${fieldLabel}: order must be ASCENDING or DESCENDING`);
          }
          if (typeof field.fieldPath === 'string') {
            if (fieldPaths.has(field.fieldPath)) {
              fail(`${label}: duplicate fieldPath "${field.fieldPath}"`);
            }
            fieldPaths.add(field.fieldPath);
          }
          descriptors.push(`${field.fieldPath}:${field.order}`);
        });
        const descriptor = `${index.collectionGroup}:${descriptors.join(',')}`;
        if (seen.has(descriptor)) fail(`${label}: duplicate index definition ${descriptor}`);
        seen.add(descriptor);
      });
      if (indexesDoc.indexes.length === 0) {
        fail('back/firestore.indexes.json: indexes array must not be empty');
      }
    }
  }
}

if (errors.length > 0) {
  console.error('Firestore configuration validation failed:');
  for (const error of errors) console.error(` - ${error}`);
  process.exit(1);
}

console.log(
  `Firestore configuration valid: firebase.json -> ${indexesDoc.indexes.length} composite indexes, ` +
    `${indexesDoc.fieldOverrides.length} field overrides`,
);
