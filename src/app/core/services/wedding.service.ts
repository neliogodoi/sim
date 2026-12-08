import { Injectable, inject } from '@angular/core';
import {
  CollectionReference,
  DocumentData,
  Firestore,
  Query,
  addDoc as addFirestoreDoc,
  collection,
  collectionData,
  deleteDoc as deleteFirestoreDoc,
  doc,
  docData,
  getDoc,
  getDocs,
  query,
  setDoc as setFirestoreDoc,
  updateDoc as updateFirestoreDoc,
  where,
  writeBatch,
} from '@angular/fire/firestore';
import { Observable, catchError, combineLatest, from, map, of } from 'rxjs';

import {
  EntranceSong,
  GiftLink,
  Guest,
  GuestMessage,
  ImportantPerson,
  ScheduleItem,
  Vendor,
  Wedding,
  WeddingBilling,
  WeddingPartyMember,
} from '../models/wedding.models';

export const DEFAULT_WEDDING_ID = 'default';

type QueryFn<T extends DocumentData = DocumentData> = (ref: CollectionReference<T>) => Query<T>;

interface UserWeddingRef {
  weddingId: string;
  createdAt?: string;
  updatedAt?: string;
}

@Injectable({
  providedIn: 'root',
})
export class WeddingService {
  private readonly firestore = inject(Firestore);

  wedding$(weddingId = DEFAULT_WEDDING_ID): Observable<Wedding | undefined> {
    return this.doc$<Wedding>(`weddings/${weddingId}`);
  }

  billing$(weddingId = DEFAULT_WEDDING_ID): Observable<WeddingBilling | undefined> {
    return combineLatest({
      current: this.doc$<WeddingBilling>(`weddings/${weddingId}/billing/current`),
      wedding: this.wedding$(weddingId),
    }).pipe(
      map(({ current, wedding }) => {
        if (current?.status === 'active') return current;
        if (wedding?.billing?.status === 'active') return wedding.billing;
        return current ?? wedding?.billing;
      }),
    );
  }

  weddingsByOwner$(uid: string, preferredWeddingId = DEFAULT_WEDDING_ID): Observable<Wedding[]> {
    return from(this.getWeddingsByOwner(uid, preferredWeddingId)).pipe(catchError(() => of([])));
  }

  async getWeddingsByOwner(uid: string, preferredWeddingId = DEFAULT_WEDDING_ID): Promise<Wedding[]> {
    const weddingIds = new Set<string>();

    if (preferredWeddingId && (await this.isOwner(uid, preferredWeddingId))) {
      weddingIds.add(preferredWeddingId);
    }

    const indexedWeddingIds = await this.getIndexedWeddingIds(uid);
    indexedWeddingIds.forEach((weddingId) => weddingIds.add(weddingId));

    const weddings = await Promise.all(
      [...weddingIds].map(async (weddingId) => {
        if (!(await this.isOwner(uid, weddingId))) {
          return undefined;
        }

        return this.getWedding(weddingId);
      }),
    );

    return weddings.filter((wedding): wedding is Wedding => !!wedding);
  }

  guests$(weddingId = DEFAULT_WEDDING_ID): Observable<Guest[]> {
    return this.col$<Guest>(`weddings/${weddingId}/guests`);
  }

  guest$(guestId: string, weddingId = DEFAULT_WEDDING_ID): Observable<Guest | undefined> {
    return this.doc$<Guest>(`weddings/${weddingId}/guests/${guestId}`);
  }

  schedule$(weddingId = DEFAULT_WEDDING_ID): Observable<ScheduleItem[]> {
    return this.col$<ScheduleItem>(`weddings/${weddingId}/scheduleItems`).pipe(
      map((items) => items.sort((first, second) => this.scheduleSortValue(first) - this.scheduleSortValue(second))),
    );
  }

  gifts$(weddingId = DEFAULT_WEDDING_ID): Observable<GiftLink[]> {
    return this.col$<GiftLink>(`weddings/${weddingId}/giftLinks`).pipe(
      map((items) => items.sort((first, second) => first.sortOrder - second.sortOrder)),
    );
  }

  weddingParty$(weddingId = DEFAULT_WEDDING_ID): Observable<WeddingPartyMember[]> {
    return this.col$<WeddingPartyMember>(`weddings/${weddingId}/weddingParty`).pipe(
      map((items) => items.sort((first, second) => first.sortOrder - second.sortOrder)),
    );
  }

  weddingPartyMember$(memberId: string, weddingId = DEFAULT_WEDDING_ID): Observable<WeddingPartyMember | undefined> {
    return this.doc$<WeddingPartyMember>(`weddings/${weddingId}/weddingParty/${memberId}`);
  }

  entranceSongs$(weddingId = DEFAULT_WEDDING_ID): Observable<EntranceSong[]> {
    return this.col$<EntranceSong>(`weddings/${weddingId}/entranceSongs`).pipe(
      map((items) => items.sort((first, second) => first.sortOrder - second.sortOrder)),
    );
  }

  importantPeople$(weddingId = DEFAULT_WEDDING_ID): Observable<ImportantPerson[]> {
    return this.col$<ImportantPerson>(`weddings/${weddingId}/importantPeople`).pipe(
      map((items) => items.sort((first, second) => first.sortOrder - second.sortOrder)),
    );
  }

  importantPerson$(personId: string, weddingId = DEFAULT_WEDDING_ID): Observable<ImportantPerson | undefined> {
    return this.doc$<ImportantPerson>(`weddings/${weddingId}/importantPeople/${personId}`);
  }

  vendors$(weddingId = DEFAULT_WEDDING_ID): Observable<Vendor[]> {
    return this.col$<Vendor>(`weddings/${weddingId}/vendors`).pipe(
      map((items) => items.sort((first, second) => first.sortOrder - second.sortOrder)),
    );
  }

  messages$(weddingId = DEFAULT_WEDDING_ID): Observable<GuestMessage[]> {
    return this.col$<GuestMessage>(`weddings/${weddingId}/messages`);
  }

  publicMessages$(weddingId = DEFAULT_WEDDING_ID): Observable<GuestMessage[]> {
    return this.col$<GuestMessage>(`weddings/${weddingId}/messages`, (ref) =>
      query(ref, where('isVisible', '==', true)),
    );
  }

  async createWedding(weddingId: string, ownerUid: string, wedding: Partial<Wedding>): Promise<void> {
    const createdAt = new Date().toISOString();
    const batch = writeBatch(this.firestore);
    batch.set(doc(this.firestore, `weddings/${weddingId}`), {
      ...wedding,
      ownerUid,
      slug: weddingId,
      status: wedding.status || 'published',
      createdAt,
      updatedAt: createdAt,
    });
    batch.set(doc(this.firestore, `weddings/${weddingId}/owners/${ownerUid}`), {
      uid: ownerUid,
      weddingId,
      createdAt,
      updatedAt: createdAt,
    });
    batch.set(doc(this.firestore, `userWeddings/${ownerUid}/weddings/${weddingId}`), {
      weddingId,
      createdAt,
      updatedAt: createdAt,
    });
    await batch.commit();
  }

  saveWedding(wedding: Partial<Wedding>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.setDoc(`weddings/${weddingId}`, {
      ...wedding,
      slug: wedding.slug || weddingId,
      updatedAt: new Date().toISOString(),
    });
  }

  updateGuest(guestId: string, guest: Partial<Guest>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.updateDoc(`weddings/${weddingId}/guests/${guestId}`, {
      ...guest,
      updatedAt: new Date().toISOString(),
    });
  }

  addGuest(guest: Omit<Guest, 'id'>, weddingId = DEFAULT_WEDDING_ID): Promise<string> {
    return this.addDoc(`weddings/${weddingId}/guests`, {
      ...guest,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  deleteGuest(guestId: string, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.deleteDoc(`weddings/${weddingId}/guests/${guestId}`);
  }

  saveScheduleItem(item: Partial<ScheduleItem>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    if (item.id) {
      return this.updateDoc(`weddings/${weddingId}/scheduleItems/${item.id}`, item);
    }

    return this.addDoc(`weddings/${weddingId}/scheduleItems`, item).then();
  }

  deleteScheduleItem(itemId: string, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.deleteDoc(`weddings/${weddingId}/scheduleItems/${itemId}`);
  }

  saveGiftLink(gift: Partial<GiftLink>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    if (gift.id) {
      return this.updateDoc(`weddings/${weddingId}/giftLinks/${gift.id}`, gift);
    }

    return this.addDoc(`weddings/${weddingId}/giftLinks`, gift).then();
  }

  deleteGiftLink(giftId: string, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.deleteDoc(`weddings/${weddingId}/giftLinks/${giftId}`);
  }

  saveWeddingPartyMember(member: Partial<WeddingPartyMember>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    if (member.id) {
      return this.updateDoc(`weddings/${weddingId}/weddingParty/${member.id}`, member);
    }

    return this.addDoc(`weddings/${weddingId}/weddingParty`, member).then();
  }

  deleteWeddingPartyMember(memberId: string, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.deleteDoc(`weddings/${weddingId}/weddingParty/${memberId}`);
  }

  updateWeddingPartyInvitation(
    memberId: string,
    invitationStatus: 'accepted' | 'declined',
    weddingId = DEFAULT_WEDDING_ID,
  ): Promise<void> {
    return this.updateDoc(`weddings/${weddingId}/weddingParty/${memberId}`, {
      invitationStatus,
      respondedAt: new Date().toISOString(),
    });
  }

  saveEntranceSong(song: Partial<EntranceSong>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    if (song.id) {
      return this.updateDoc(`weddings/${weddingId}/entranceSongs/${song.id}`, song);
    }

    return this.addDoc(`weddings/${weddingId}/entranceSongs`, song).then();
  }

  deleteEntranceSong(songId: string, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.deleteDoc(`weddings/${weddingId}/entranceSongs/${songId}`);
  }

  saveImportantPerson(person: Partial<ImportantPerson>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    if (person.id) {
      return this.updateDoc(`weddings/${weddingId}/importantPeople/${person.id}`, person);
    }

    return this.addDoc(`weddings/${weddingId}/importantPeople`, person).then();
  }

  deleteImportantPerson(personId: string, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.deleteDoc(`weddings/${weddingId}/importantPeople/${personId}`);
  }

  updateImportantPersonInvitation(
    personId: string,
    invitationStatus: 'accepted' | 'declined',
    weddingId = DEFAULT_WEDDING_ID,
  ): Promise<void> {
    return this.updateDoc(`weddings/${weddingId}/importantPeople/${personId}`, {
      invitationStatus,
      respondedAt: new Date().toISOString(),
    });
  }

  saveVendor(vendor: Partial<Vendor>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    if (vendor.id) {
      return this.updateDoc(`weddings/${weddingId}/vendors/${vendor.id}`, vendor);
    }

    return this.addDoc(`weddings/${weddingId}/vendors`, vendor).then();
  }

  deleteVendor(vendorId: string, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.deleteDoc(`weddings/${weddingId}/vendors/${vendorId}`);
  }

  addMessage(message: Omit<GuestMessage, 'id'>, weddingId = DEFAULT_WEDDING_ID): Promise<string> {
    return this.addDoc(`weddings/${weddingId}/messages`, {
      ...message,
      createdAt: new Date().toISOString(),
    });
  }

  updateMessage(messageId: string, message: Partial<GuestMessage>, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.updateDoc(`weddings/${weddingId}/messages/${messageId}`, message);
  }

  deleteMessage(messageId: string, weddingId = DEFAULT_WEDDING_ID): Promise<void> {
    return this.deleteDoc(`weddings/${weddingId}/messages/${messageId}`);
  }

  private doc$<T extends DocumentData = DocumentData>(path: string): Observable<T | undefined> {
    const ref = doc(this.firestore, path);
    return (docData(ref, { idField: 'id' }) as Observable<T | undefined>).pipe(
      catchError(() => of(undefined)),
    );
  }

  private col$<T extends DocumentData = DocumentData>(path: string, queryFn?: QueryFn<T>): Observable<T[]> {
    const ref = collection(this.firestore, path) as CollectionReference<T>;
    const target = queryFn ? queryFn(ref) : ref;
    return (collectionData(target, { idField: 'id' }) as Observable<T[]>).pipe(catchError(() => of([])));
  }

  private async setDoc(path: string, data: DocumentData): Promise<void> {
    const ref = doc(this.firestore, path);
    await setFirestoreDoc(ref, data, { merge: true });
  }

  private async addDoc(path: string, data: DocumentData): Promise<string> {
    const ref = collection(this.firestore, path);
    const result = await addFirestoreDoc(ref, this.cleanData(data));
    return result.id;
  }

  private async updateDoc(path: string, data: DocumentData): Promise<void> {
    const ref = doc(this.firestore, path);
    await updateFirestoreDoc(ref, this.cleanData(data));
  }

  private async deleteDoc(path: string): Promise<void> {
    const ref = doc(this.firestore, path);
    await deleteFirestoreDoc(ref);
  }

  private async getIndexedWeddingIds(uid: string): Promise<string[]> {
    try {
      const snapshot = await getDocs(collection(this.firestore, `userWeddings/${uid}/weddings`));
      return snapshot.docs.map((weddingDoc) => {
        const data = weddingDoc.data() as UserWeddingRef;
        return data.weddingId || weddingDoc.id;
      });
    } catch {
      return [];
    }
  }

  private async isOwner(uid: string, weddingId: string): Promise<boolean> {
    try {
      const snapshot = await getDoc(doc(this.firestore, `weddings/${weddingId}/owners/${uid}`));
      return snapshot.exists();
    } catch {
      return false;
    }
  }

  private async getWedding(weddingId: string): Promise<Wedding | undefined> {
    const snapshot = await getDoc(doc(this.firestore, `weddings/${weddingId}`));
    return snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as Wedding) : undefined;
  }

  private cleanData(data: DocumentData): DocumentData {
    return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
  }

  private scheduleSortValue(item: ScheduleItem): number {
    if (item.date) {
      const dateTime = new Date(`${item.date}T${this.normalizeTime(item.startsAt)}`);
      if (!Number.isNaN(dateTime.getTime())) {
        return dateTime.getTime();
      }
    }

    return item.sortOrder;
  }

  private normalizeTime(value?: string): string {
    if (!value) {
      return '00:00:00';
    }

    if (/^\d{2}:\d{2}$/.test(value)) {
      return `${value}:00`;
    }

    return value;
  }
}
