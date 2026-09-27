import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { setDoc, doc, updateDoc } from 'firebase/firestore';

let testEnv: RulesTestEnvironment;

const PROJECT_ID = 'stellar-7ce04';

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync('back/firestore.rules', 'utf8'),
      host: 'localhost',
      port: 8091,
    },
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

afterEach(async () => {
  await testEnv.clearFirestore();
});

describe('C1 — invoices: collaboratorAddress no debe ser escribible por el cliente', () => {

  test('CREATE con collaboratorAddress → DEBE FALLAR (ataque C1 exacto)', async () => {
    const attackerDb = testEnv.authenticatedContext('attacker-uid').firestore();

    await assertFails(
      setDoc(doc(attackerDb, 'invoices/inv-attack-1'), {
        clientId: 'cli-victim',
        totalAmount: 1000,
        status: 'pending',
        createdBy: 'attacker-uid',
        collaboratorAddress: 'GDATTACKERADDRESSXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
      })
    );
  });

  test('CREATE con collaboratorExternalId → DEBE FALLAR', async () => {
    const attackerDb = testEnv.authenticatedContext('attacker-uid').firestore();

    await assertFails(
      setDoc(doc(attackerDb, 'invoices/inv-attack-2'), {
        clientId: 'cli-victim',
        totalAmount: 1000,
        status: 'pending',
        createdBy: 'attacker-uid',
        collaboratorExternalId: 'ext-attacker',
      })
    );
  });

  test('CREATE con collaboratorEmail → DEBE FALLAR', async () => {
    const attackerDb = testEnv.authenticatedContext('attacker-uid').firestore();

    await assertFails(
      setDoc(doc(attackerDb, 'invoices/inv-attack-3'), {
        clientId: 'cli-victim',
        totalAmount: 1000,
        status: 'pending',
        createdBy: 'attacker-uid',
        collaboratorEmail: 'attacker@evil.com',
      })
    );
  });

  test('CREATE sin campos de colaborador → DEBE PASAR (no romper flujo legítimo)', async () => {
    const clientDb = testEnv.authenticatedContext('legit-client-uid').firestore();

    await assertSucceeds(
      setDoc(doc(clientDb, 'invoices/inv-legit-1'), {
        clientId: 'legit-client-uid',
        totalAmount: 1000,
        status: 'pending',
        createdBy: 'legit-client-uid',
      })
    );
  });

  test('UPDATE añadiendo collaboratorAddress a factura existente → DEBE FALLAR', async () => {
    // Sembrar el documento sin reglas (contexto admin del test)
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'invoices/inv-existing'), {
        clientId: 'cli-1',
        totalAmount: 5000,
        status: 'pending',
        createdBy: 'cli-1',
      });
    });

    const attackerDb = testEnv.authenticatedContext('attacker-uid').firestore();

    await assertFails(
      updateDoc(doc(attackerDb, 'invoices/inv-existing'), {
        collaboratorAddress: 'GDATTACKERADDRESSXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
      })
    );
  });

  test('UPDATE válido (sin campos de colaborador) → DEBE PASAR', async () => {
    // Sembrar documento
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'invoices/inv-update-valid'), {
        clientId: 'cli-1',
        totalAmount: 5000,
        status: 'pending',
        createdBy: 'cli-1',
      });
    });

    const ownerDb = testEnv.authenticatedContext('cli-1').firestore();

    await assertSucceeds(
      updateDoc(doc(ownerDb, 'invoices/inv-update-valid'), {
        status: 'accepted',
      })
    );
  });
});
