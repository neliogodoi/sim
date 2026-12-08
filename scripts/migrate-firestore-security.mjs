import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const projectId = process.env.FIREBASE_PROJECT_ID;
const applyChanges = process.argv.includes('--apply');
if (!projectId) throw new Error('Defina FIREBASE_PROJECT_ID explicitamente para revisar a migração.');
if (!getApps().length) initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();
const weddings = await db.collection('weddings').get();
const report = [];

for (const weddingDoc of weddings.docs) {
  const ownerDocs = await weddingDoc.ref.collection('owners').get();
  const data = weddingDoc.data();
  const uniqueOwner = ownerDocs.size === 1 ? ownerDocs.docs[0].id : undefined;
  const changes = [];

  if (!data.ownerUid && uniqueOwner) changes.push(`definir ownerUid=${uniqueOwner}`);
  if (data.billing) changes.push('mover billing para subcoleção privada');
  if (!data.ownerUid && !uniqueOwner) changes.push('AÇÃO MANUAL: não há proprietário único comprovável');
  if (data.ownerUid && uniqueOwner && data.ownerUid !== uniqueOwner) changes.push('AÇÃO MANUAL: ownerUid diverge do único documento owner');
  report.push({ weddingId: weddingDoc.id, changes });

  if (applyChanges) {
    const batch = db.batch();
    if (!data.ownerUid && uniqueOwner) batch.update(weddingDoc.ref, { ownerUid: uniqueOwner });
    if (data.billing) {
      batch.set(weddingDoc.ref.collection('billing').doc('current'), {
        ...data.billing,
        provider: 'asaas',
        migratedAt: new Date().toISOString(),
      });
      batch.update(weddingDoc.ref, { billing: FieldValue.delete() });
    }
    if (changes.length) await batch.commit();
  }
}

console.log(JSON.stringify({ mode: applyChanges ? 'apply' : 'dry-run', projectId, report }, null, 2));
if (!applyChanges) console.log('Nenhum dado foi alterado. Para aplicar, revise o relatório e passe --apply.');
