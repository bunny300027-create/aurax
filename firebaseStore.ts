import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc
} from 'firebase/firestore';
import { db, hasFirebaseConfig } from './firebaseClient';
import { Event, EventCategory, Registration } from './types';

const EVENTS_COLLECTION = 'events';
const REGISTRATIONS_COLLECTION = 'registrations';
const REGISTRATION_ROLL_LOCKS_COLLECTION = 'registration_roll_locks';

type RegistrationWritePayload = Omit<Registration, 'id'>;

const removeUndefinedDeep = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => removeUndefinedDeep(item));
  }

  if (value && typeof value === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, itemValue] of Object.entries(value)) {
      if (itemValue !== undefined) {
        cleaned[key] = removeUndefinedDeep(itemValue);
      }
    }
    return cleaned;
  }

  return value;
};

const DEFAULT_EVENT_FALLBACK: Event = {
  id: 'event-placeholder',
  name: 'Untitled Event',
  category: EventCategory.NON_TECH,
  subCategory: 'NONE',
  description: '',
  maxTeamSize: 1,
  minTeamSize: 1,
  venue: 'TBD',
  date: 'TBD',
  time: 'TBD',
  status: 'OPEN'
};

const getNormalizedMemberRolls = (registration: Partial<Registration>): string[] => {
  const explicitRolls = Array.isArray(registration.memberRolls)
    ? registration.memberRolls
    : [];

  const derivedRolls = Array.isArray(registration.members)
    ? registration.members
        .map((member) => member.rollNumber)
        .filter((roll) => typeof roll === 'string')
    : [];

  const allRolls = [...explicitRolls, ...derivedRolls]
    .map((roll) => roll.trim())
    .filter((roll) => roll.length > 0);

  return Array.from(new Set(allRolls));
};

const toSafeEvent = (
  eventId: string,
  rawValue: Partial<Event>,
  knownDefaults: Map<string, Event>
): Event => {
  const fallback = knownDefaults.get(eventId) || {
    ...DEFAULT_EVENT_FALLBACK,
    id: eventId,
    name: rawValue.name || eventId
  };

  return {
    ...fallback,
    ...rawValue,
    id: eventId
  };
};

const toRegistration = (registrationId: string, raw: Partial<Registration>): Registration => {
  const createdAt =
    typeof raw.createdAt === 'number'
      ? raw.createdAt
      : Date.parse(raw.timestamp || '') || Date.now();

  return {
    id: registrationId,
    eventId: typeof raw.eventId === 'string' ? raw.eventId : '',
    eventName: typeof raw.eventName === 'string' ? raw.eventName : 'Unknown Event',
    teamName: typeof raw.teamName === 'string' ? raw.teamName : undefined,
    alternatePhone:
      typeof raw.alternatePhone === 'string' ? raw.alternatePhone : undefined,
    substituteName:
      typeof raw.substituteName === 'string' ? raw.substituteName : undefined,
    members: Array.isArray(raw.members) ? raw.members : [],
    memberRolls: getNormalizedMemberRolls(raw),
    timestamp:
      typeof raw.timestamp === 'string'
        ? raw.timestamp
        : new Date(createdAt).toLocaleString(),
    createdAt
  };
};

const getRollLockDocId = (eventId: string, rollNumber: string): string =>
  `${eventId}_${rollNumber}`;

const getRegistrationWritePayload = (
  registration: Registration,
  createdAtOverride?: number
): RegistrationWritePayload => {
  const createdAt =
    typeof createdAtOverride === 'number'
      ? createdAtOverride
      : typeof registration.createdAt === 'number'
        ? registration.createdAt
        : Date.parse(registration.timestamp) || Date.now();

  return removeUndefinedDeep({
    eventId: registration.eventId,
    eventName: registration.eventName,
    teamName: registration.teamName,
    alternatePhone: registration.alternatePhone,
    substituteName: registration.substituteName,
    members: registration.members,
    memberRolls: getNormalizedMemberRolls(registration),
    timestamp: registration.timestamp,
    createdAt
  }) as RegistrationWritePayload;
};

export const isFirebaseEnabled = (): boolean => hasFirebaseConfig && db !== null;

export const fetchEvents = async (fallbackEvents: Event[]): Promise<Event[]> => {
  if (!db) return fallbackEvents;

  const defaultsById = new Map(fallbackEvents.map((event) => [event.id, event]));
  const eventsCollection = collection(db, EVENTS_COLLECTION);
  const snapshot = await getDocs(eventsCollection);

  if (snapshot.empty) {
    return fallbackEvents;
  }

  const fetchedEvents = snapshot.docs.map((eventDoc) => {
    const raw = eventDoc.data() as Partial<Event>;
    return toSafeEvent(eventDoc.id, raw, defaultsById);
  });

  const orderMap = new Map(fallbackEvents.map((event, index) => [event.id, index]));
  fetchedEvents.sort((first, second) => {
    const firstOrder = orderMap.get(first.id) ?? Number.MAX_SAFE_INTEGER;
    const secondOrder = orderMap.get(second.id) ?? Number.MAX_SAFE_INTEGER;
    return firstOrder - secondOrder;
  });

  return fetchedEvents;
};

export const subscribeEvents = (
  fallbackEvents: Event[],
  onNext: (events: Event[]) => void,
  onError?: (error: Error) => void
): (() => void) => {
  if (!db) {
    onNext(fallbackEvents);
    return () => undefined;
  }

  const defaultsById = new Map(fallbackEvents.map((event) => [event.id, event]));
  const orderMap = new Map(fallbackEvents.map((event, index) => [event.id, index]));

  const unsubscribe = onSnapshot(
    collection(db, EVENTS_COLLECTION),
    (snapshot) => {
      if (snapshot.empty) {
        onNext(fallbackEvents);
        return;
      }

      const fetchedEvents = snapshot.docs.map((eventDoc) => {
        const raw = eventDoc.data() as Partial<Event>;
        return toSafeEvent(eventDoc.id, raw, defaultsById);
      });

      fetchedEvents.sort((first, second) => {
        const firstOrder = orderMap.get(first.id) ?? Number.MAX_SAFE_INTEGER;
        const secondOrder = orderMap.get(second.id) ?? Number.MAX_SAFE_INTEGER;
        return firstOrder - secondOrder;
      });

      onNext(fetchedEvents);
    },
    (error) => {
      if (onError) {
        onError(error as Error);
      }
    }
  );

  return unsubscribe;
};

export const fetchRegistrations = async (): Promise<Registration[]> => {
  if (!db) return [];

  const registrationsQuery = query(
    collection(db, REGISTRATIONS_COLLECTION),
    orderBy('createdAt', 'desc')
  );
  const snapshot = await getDocs(registrationsQuery);

  return snapshot.docs.map((regDoc) =>
    toRegistration(regDoc.id, regDoc.data() as Partial<Registration>)
  );
};

export const subscribeRegistrations = (
  onNext: (registrations: Registration[]) => void,
  onError?: (error: Error) => void
): (() => void) => {
  if (!db) {
    onNext([]);
    return () => undefined;
  }

  const registrationsQuery = query(
    collection(db, REGISTRATIONS_COLLECTION),
    orderBy('createdAt', 'desc')
  );

  const unsubscribe = onSnapshot(
    registrationsQuery,
    (snapshot) => {
      const registrations = snapshot.docs.map((regDoc) =>
        toRegistration(regDoc.id, regDoc.data() as Partial<Registration>)
      );
      onNext(registrations);
    },
    (error) => {
      if (onError) {
        onError(error as Error);
      }
    }
  );

  return unsubscribe;
};

export const createRegistration = async (registration: Registration): Promise<string> => {
  if (!db) throw new Error('Firebase is not configured.');

  const createdAt =
    typeof registration.createdAt === 'number'
      ? registration.createdAt
      : Date.parse(registration.timestamp) || Date.now();

  const payload = getRegistrationWritePayload(registration, createdAt);
  const memberRolls = payload.memberRolls || [];

  if (memberRolls.length === 0) {
    throw new Error('Registration must include at least one valid roll number.');
  }

  const registrationRef = doc(collection(db, REGISTRATIONS_COLLECTION));

  await runTransaction(db, async (transaction) => {
    const eventRef = doc(db, EVENTS_COLLECTION, payload.eventId);
    const eventSnapshot = await transaction.get(eventRef);
    if (!eventSnapshot.exists()) {
      throw new Error('This event is no longer available.');
    }

    const eventData = eventSnapshot.data() as Partial<Event>;
    if (eventData.status !== 'OPEN') {
      const eventName =
        typeof eventData.name === 'string' ? eventData.name : payload.eventName;
      throw new Error(`${eventName} is currently offline. Registration is closed.`);
    }

    for (const rollNumber of memberRolls) {
      const lockRef = doc(
        db,
        REGISTRATION_ROLL_LOCKS_COLLECTION,
        getRollLockDocId(payload.eventId, rollNumber)
      );
      const lockSnapshot = await transaction.get(lockRef);
      if (lockSnapshot.exists()) {
        throw new Error(
          `Roll number ${rollNumber} is already registered for ${payload.eventName}.`
        );
      }
    }

    transaction.set(registrationRef, payload);

    for (const rollNumber of memberRolls) {
      const lockRef = doc(
        db,
        REGISTRATION_ROLL_LOCKS_COLLECTION,
        getRollLockDocId(payload.eventId, rollNumber)
      );

      transaction.set(lockRef, {
        eventId: payload.eventId,
        rollNumber,
        registrationId: registrationRef.id,
        createdAt
      });
    }
  });

  return registrationRef.id;
};

export const updateRegistration = async (
  registration: Registration
): Promise<void> => {
  if (!db) throw new Error('Firebase is not configured.');

  const payload = getRegistrationWritePayload(registration);
  const registrationRef = doc(db, REGISTRATIONS_COLLECTION, registration.id);

  await runTransaction(db, async (transaction) => {
    const existingSnapshot = await transaction.get(registrationRef);
    if (!existingSnapshot.exists()) {
      throw new Error('Registration not found.');
    }

    const existing = existingSnapshot.data() as Partial<Registration>;
    const existingEventId =
      typeof existing.eventId === 'string' ? existing.eventId : payload.eventId;
    const oldMemberRolls = getNormalizedMemberRolls(existing);
    const newMemberRolls = payload.memberRolls || [];

    const removeLocks =
      existingEventId === payload.eventId
        ? oldMemberRolls.filter((roll) => !newMemberRolls.includes(roll)).map((roll) => ({
            eventId: existingEventId,
            roll
          }))
        : oldMemberRolls.map((roll) => ({ eventId: existingEventId, roll }));

    const addLocks =
      existingEventId === payload.eventId
        ? newMemberRolls.filter((roll) => !oldMemberRolls.includes(roll)).map((roll) => ({
            eventId: payload.eventId,
            roll
          }))
        : newMemberRolls.map((roll) => ({ eventId: payload.eventId, roll }));

    for (const { eventId, roll } of addLocks) {
      const lockRef = doc(
        db,
        REGISTRATION_ROLL_LOCKS_COLLECTION,
        getRollLockDocId(eventId, roll)
      );
      const lockSnapshot = await transaction.get(lockRef);
      if (
        lockSnapshot.exists() &&
        lockSnapshot.data().registrationId !== registration.id
      ) {
        throw new Error(
          `Roll number ${roll} is already registered for this event.`
        );
      }
    }

    transaction.update(registrationRef, payload);

    for (const { eventId, roll } of removeLocks) {
      const lockRef = doc(
        db,
        REGISTRATION_ROLL_LOCKS_COLLECTION,
        getRollLockDocId(eventId, roll)
      );
      transaction.delete(lockRef);
    }

    for (const { eventId, roll } of addLocks) {
      const lockRef = doc(
        db,
        REGISTRATION_ROLL_LOCKS_COLLECTION,
        getRollLockDocId(eventId, roll)
      );
      transaction.set(lockRef, {
        eventId,
        rollNumber: roll,
        registrationId: registration.id,
        createdAt: payload.createdAt
      });
    }
  });
};

export const deleteRegistration = async (registrationId: string): Promise<void> => {
  if (!db) throw new Error('Firebase is not configured.');

  const registrationRef = doc(db, REGISTRATIONS_COLLECTION, registrationId);

  await runTransaction(db, async (transaction) => {
    const existingSnapshot = await transaction.get(registrationRef);
    if (!existingSnapshot.exists()) {
      return;
    }

    const existing = existingSnapshot.data() as Partial<Registration>;
    const eventId = typeof existing.eventId === 'string' ? existing.eventId : '';
    const memberRolls = getNormalizedMemberRolls(existing);

    transaction.delete(registrationRef);

    for (const rollNumber of memberRolls) {
      if (!eventId) continue;
      const lockRef = doc(
        db,
        REGISTRATION_ROLL_LOCKS_COLLECTION,
        getRollLockDocId(eventId, rollNumber)
      );
      transaction.delete(lockRef);
    }
  });
};

export const updateEvent = async (event: Event): Promise<void> => {
  if (!db) throw new Error('Firebase is not configured.');
  await setDoc(doc(db, EVENTS_COLLECTION, event.id), event, { merge: true });
};
