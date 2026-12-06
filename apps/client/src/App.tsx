import React, { useEffect, useState } from 'react';
import { HomePage } from '@/pages/HomePage';
import { RoomPage } from '@/pages/RoomPage';
import { roomController } from '@/services/roomController';
import { loadStoredSession, useRoomStore } from '@/stores/useRoomStore';

export const App: React.FC = () => {
  const roomId = useRoomStore((s) => s.roomId);
  const snapshot = useRoomStore((s) => s.snapshot);
  const [resuming, setResuming] = useState(() =>
    Boolean(loadStoredSession() && !useRoomStore.getState().roomId),
  );

  useEffect(() => {
    roomController.bindSocketListeners();
    const stored = loadStoredSession();
    if (stored && !useRoomStore.getState().roomId) {
      void roomController
        .resumeSession(stored.roomId, stored.participantId, stored.sessionToken)
        .finally(() => setResuming(false));
    }
  }, []);

  useEffect(() => {
    if (snapshot) {
      document.title = `${snapshot.roomName} | CineTogether`;
    } else {
      document.title = 'CineTogether — Private Watch Party';
    }
  }, [snapshot]);

  if (resuming && !roomId) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090d] text-sm text-zinc-300">
        Restoring your watch party session...
      </div>
    );
  }

  return roomId && snapshot ? <RoomPage /> : <HomePage />;
};

export default App;
