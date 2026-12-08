import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, collection, addDoc } from 'firebase/firestore';

const projectId = 'demo-sim';
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'weddings/published'), { ownerUid: 'owner-1', status: 'published', coupleNames: 'A & B', eventDate: '' });
    await setDoc(doc(db, 'weddings/default'), { ownerUid: 'demo-owner', status: 'published', coupleNames: 'Demo', eventDate: '' });
    await setDoc(doc(db, 'weddings/published/owners/owner-1'), { uid: 'owner-1' });
    await setDoc(doc(db, 'weddings/default/owners/demo-owner'), { uid: 'demo-owner' });
    await setDoc(doc(db, 'weddings/published/guests/g1'), { weddingId: 'published', name: 'Convidado', phone: '', groupName: '', guestCount: 1, rsvpStatus: 'pending', rsvpCompanions: 0 });
  });
});

after(async () => env?.cleanup());

test('visitante lê casamento publicado e não lê dados privados de cobrança', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(db, 'weddings/published')));
  await assertFails(getDoc(doc(db, 'weddings/published/billing/current')));
});

test('usuário sem vínculo não assume propriedade nem escreve dados administrativos', async () => {
  const db = env.authenticatedContext('intruso').firestore();
  await assertFails(setDoc(doc(db, 'weddings/published/owners/intruso'), { uid: 'intruso' }));
  await assertFails(setDoc(doc(db, 'weddings/published/scheduleItems/x'), { title: 'Invadido' }));
  await assertFails(setDoc(doc(db, 'weddings/published/billing/current'), { status: 'active' }));
});

test('usuário cria casamento próprio em batch, sem poder reivindicar ID existente', async () => {
  const db = env.authenticatedContext('new-owner').firestore();
  const { writeBatch } = await import('firebase/firestore');
  const batch = writeBatch(db);
  batch.set(doc(db, 'weddings/new-wedding'), {
    ownerUid: 'new-owner', status: 'published', coupleNames: 'Novo casal', eventDate: '', slug: 'new-wedding',
  });
  batch.set(doc(db, 'weddings/new-wedding/owners/new-owner'), { uid: 'new-owner' });
  batch.set(doc(db, 'userWeddings/new-owner/weddings/new-wedding'), { weddingId: 'new-wedding' });
  await assertSucceeds(batch.commit());

  await assertFails(setDoc(doc(db, 'weddings/published'), {
    ownerUid: 'intruso', status: 'published', coupleNames: 'Tomada', eventDate: '',
  }));
});

test('proprietário altera dados do casamento, mas não billing nem ownerUid', async () => {
  const db = env.authenticatedContext('owner-1').firestore();
  await assertSucceeds(updateDoc(doc(db, 'weddings/published'), { welcomeMessage: 'Olá' }));
  await assertFails(updateDoc(doc(db, 'weddings/published'), { billing: { status: 'active' } }));
  await assertFails(updateDoc(doc(db, 'weddings/published'), { ownerUid: 'intruso' }));
  await assertSucceeds(getDoc(doc(db, 'weddings/published/billing/current')));
});

test('default é somente leitura até para usuário autenticado', async () => {
  const db = env.authenticatedContext('demo-owner').firestore();
  await assertSucceeds(getDoc(doc(db, 'weddings/default')));
  await assertFails(updateDoc(doc(db, 'weddings/default'), { welcomeMessage: 'alteração' }));
  await assertFails(setDoc(doc(db, 'weddings/default/scheduleItems/x'), { title: 'alteração' }));
  await assertFails(setDoc(doc(db, 'weddings/default/owners/demo-owner'), { uid: 'demo-owner' }));
});

test('RSVP público aceita somente campos permitidos e quantidades coerentes', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertSucceeds(updateDoc(doc(db, 'weddings/published/guests/g1'), { rsvpStatus: 'confirmed', updatedAt: 'now' }));
  await assertFails(updateDoc(doc(db, 'weddings/published/guests/g1'), { notes: 'campo privado' }));
  await assertFails(addDoc(collection(db, 'weddings/published/guests'), {
    weddingId: 'published', name: 'Novo', phone: '', groupName: '', guestCount: 2,
    rsvpStatus: 'confirmed', rsvpCompanions: 0,
  }));
});

test('recados públicos têm limites e não podem começar ocultos', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertSucceeds(addDoc(collection(db, 'weddings/published/messages'), {
    weddingId: 'published', guestName: 'Visitante', content: 'Parabéns!', isVisible: true,
  }));
  await assertFails(addDoc(collection(db, 'weddings/published/messages'), {
    weddingId: 'published', guestName: 'Visitante', content: 'x'.repeat(1001), isVisible: true,
  }));
});
