import { create } from 'zustand';
import type {
  IceServerConfig,
  ParticipantPublic,
  RoomSnapshot,
  TurnProviderKind,
} from '@cinetogether/shared';

const SESSION_STORAGE_KEY = 'cinetogether.session.v1';

export interface StoredSession {
  roomId: string;
  participantId: string;
  sessionToken: string;
  inviteToken?: string;
}

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (parsed.roomId && parsed.participantId && parsed.sessionToken) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession | null): void {
  try {
    if (!session) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

export type SocketConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

interface RoomState {
  connectionStatus: SocketConnectionStatus;
  roomId: string | null;
  participantId: string | null;
  sessionToken: string | null;
  inviteToken: string | null;
  iceServers: IceServerConfig[];
  turnConfigured: boolean;
  turnProvider: TurnProviderKind;
  iceWarning: string | null;
  snapshot: RoomSnapshot | null;
  roomError: string | null;
  expiredReason: string | null;

  setConnectionStatus: (status: SocketConnectionStatus) => void;
  setSession: (params: {
    roomId: string;
    participantId: string;
    sessionToken: string;
    inviteToken?: string;
    iceServers: IceServerConfig[];
    turnConfigured?: boolean;
    turnProvider?: TurnProviderKind;
    iceWarning?: string;
    snapshot: RoomSnapshot;
  }) => void;
  setIceConfig: (params: {
    iceServers: IceServerConfig[];
    turnConfigured: boolean;
    turnProvider: TurnProviderKind;
    iceWarning?: string;
  }) => void;
  updateSnapshot: (snapshot: RoomSnapshot) => void;
  setInviteToken: (inviteToken: string) => void;
  setRoomError: (error: string | null) => void;
  setExpiredReason: (reason: string | null) => void;
  clearRoom: () => void;
}

export const useRoomStore = create<RoomState>((set, get) => ({
  connectionStatus: 'disconnected',
  roomId: null,
  participantId: null,
  sessionToken: null,
  inviteToken: null,
  iceServers: [],
  turnConfigured: false,
  turnProvider: 'none',
  iceWarning: null,
  snapshot: null,
  roomError: null,
  expiredReason: null,

  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),

  setSession: ({
    roomId,
    participantId,
    sessionToken,
    inviteToken,
    iceServers,
    turnConfigured,
    turnProvider,
    iceWarning,
    snapshot,
  }) => {
    const resolvedInvite = inviteToken ?? snapshot.inviteToken ?? get().inviteToken ?? undefined;
    saveStoredSession({
      roomId,
      participantId,
      sessionToken,
      inviteToken: resolvedInvite,
    });
    set({
      roomId,
      participantId,
      sessionToken,
      inviteToken: resolvedInvite ?? null,
      iceServers,
      turnConfigured: Boolean(turnConfigured),
      turnProvider: turnProvider ?? 'none',
      iceWarning: iceWarning ?? null,
      snapshot,
      roomError: null,
      expiredReason: null,
    });
  },

  setIceConfig: ({ iceServers, turnConfigured, turnProvider, iceWarning }) =>
    set({
      iceServers,
      turnConfigured,
      turnProvider,
      iceWarning: iceWarning ?? null,
    }),

  updateSnapshot: (snapshot) => {
    const currentInvite = get().inviteToken;
    const nextInvite = snapshot.inviteToken ?? currentInvite;
    set({
      snapshot,
      inviteToken: nextInvite,
    });
  },

  setInviteToken: (inviteToken) => {
    const state = get();
    if (state.roomId && state.participantId && state.sessionToken) {
      saveStoredSession({
        roomId: state.roomId,
        participantId: state.participantId,
        sessionToken: state.sessionToken,
        inviteToken,
      });
    }
    set({ inviteToken });
  },

  setRoomError: (roomError) => set({ roomError }),
  setExpiredReason: (expiredReason) => set({ expiredReason }),

  clearRoom: () => {
    saveStoredSession(null);
    set({
      roomId: null,
      participantId: null,
      sessionToken: null,
      inviteToken: null,
      iceServers: [],
      turnConfigured: false,
      turnProvider: 'none',
      iceWarning: null,
      snapshot: null,
      roomError: null,
      expiredReason: null,
    });
  },
}));

export function selectLocalParticipant(state: RoomState): ParticipantPublic | null {
  if (!state.snapshot || !state.participantId) return null;
  return state.snapshot.participants.find((p) => p.id === state.participantId) ?? null;
}

export function selectRemoteParticipant(state: RoomState): ParticipantPublic | null {
  if (!state.snapshot || !state.participantId) return null;
  return state.snapshot.participants.find((p) => p.id !== state.participantId) ?? null;
}
