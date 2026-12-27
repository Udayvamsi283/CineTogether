import React, { useEffect, useState } from 'react';
import { HomePage } from '@/pages/HomePage';
import { NativeOverlayPage } from '@/pages/NativeOverlayPage';
import { RoomPage } from '@/pages/RoomPage';
import { roomController } from '@/services/roomController';
import { loadStoredSession, useRoomStore } from '@/stores/useRoomStore';

export const App: React.FC = () => {
  const isOverlayRoute =
    typeof window !== 'undefined' && window.location.hash.startsWith('#/native-overlay');

  const roomId = useRoomStore((s) => s.roomId);
  const snapshot = useRoomStore((s) => s.snapshot);
  const [resuming, setResuming] = useState(() =>
    !isOverlayRoute && Boolean(loadStoredSession() && !useRoomStore.getState().roomId),
  );

  useEffect(() => {
    if (isOverlayRoute) return;
    let active = true;
    void roomController.initDesktopRuntime().finally(() => {
      if (!active) return;
      roomController.bindSocketListeners();
      const stored = loadStoredSession();
      if (stored && !useRoomStore.getState().roomId) {
        void roomController
          .resumeSession(stored.roomId, stored.participantId, stored.sessionToken)
          .finally(() => {
            if (active) setResuming(false);
          });
      }
    });
    return () => {
      active = false;
    };
  }, [isOverlayRoute]);

  useEffect(() => {
    if (isOverlayRoute) return;
    if (snapshot) {
      document.title = `${snapshot.roomName} | CineTogether`;
    } else {
      document.title = 'CineTogether — Private Watch Party';
    }
  }, [snapshot, isOverlayRoute]);

  if (isOverlayRoute) {
    return <NativeOverlayPage />;
  }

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
