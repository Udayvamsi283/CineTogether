import React, { useEffect, useRef, useState } from 'react';
import { Send, X } from 'lucide-react';
import { REACTION_EMOJIS } from '@cinetogether/shared';
import { roomController } from '@/services/roomController';
import { useChatStore } from '@/stores/useChatStore';
import { useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const ChatSidebar: React.FC = () => {
  const chatOpen = useUiStore((s) => s.chatOpen);
  const setChatOpen = useUiStore((s) => s.setChatOpen);
  const messages = useChatStore((s) => s.messages);
  const markRead = useChatStore((s) => s.markRead);
  const localParticipantId = useRoomStore((s) => s.participantId);

  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (chatOpen) {
      markRead();
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatOpen, messages.length, markRead]);

  if (!chatOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSendError(null);
    setDraft('');
    try {
      await roomController.sendChatMessage(text);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Failed to send message.');
      setDraft(text);
    }
  };

  // IME-safe Enter-to-submit (handles isComposing and Safari keyCode === 229)
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      formRef.current?.requestSubmit();
    }
  };

  return (
    <aside
      aria-label="Room chat"
      className="flex h-full w-full flex-col border-l border-white/10 bg-[#0e0e16] sm:w-80 lg:w-88 shrink-0"
    >
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Watch Party Chat</h2>
          <p className="text-[11px] text-zinc-500">Session-only · Not persisted to disk</p>
        </div>
        <button
          type="button"
          onClick={() => setChatOpen(false)}
          aria-label="Close chat panel"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Message stream */}
      <div className="ct-scroller flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3">
        {messages.map((msg) => {
          if (msg.kind === 'system') {
            return (
              <div
                key={msg.id}
                className="rounded-lg bg-white/4 px-2.5 py-1.5 text-center text-[11px] text-zinc-400"
              >
                {msg.text}
              </div>
            );
          }

          const isSelf = msg.participantId === localParticipantId;
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
            >
              <div className="mb-0.5 flex items-center gap-1.5 px-1 text-[10px] text-zinc-400">
                <span className="font-medium text-zinc-300">
                  {isSelf ? 'You' : msg.displayName}
                </span>
                <span>{formatTime(msg.timestamp)}</span>
              </div>
              <div
                className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                  isSelf
                    ? 'rounded-tr-sm bg-violet-600 text-white'
                    : 'rounded-tl-sm border border-white/8 bg-[#181824] text-zinc-100'
                }`}
              >
                {msg.text}
              </div>
            </div>
          );
        })}
        <div ref={listEndRef} />
      </div>

      {/* Quick Reactions */}
      <div className="flex items-center justify-between border-t border-white/8 px-3 py-2">
        {REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => roomController.sendReaction(emoji)}
            aria-label={`Send ${emoji} reaction`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-base transition hover:scale-110 hover:bg-white/10"
          >
            {emoji}
          </button>
        ))}
      </div>

      {sendError && (
        <p className="px-3 pb-1 text-[11px] text-rose-300" role="alert">
          {sendError}
        </p>
      )}

      {/* Message composer */}
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="flex items-end gap-2 border-t border-white/10 p-3"
      >
        <label htmlFor="chat-message-input" className="visually-hidden">
          Chat message
        </label>
        <textarea
          id="chat-message-input"
          rows={1}
          maxLength={1000}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Message friend..."
          className="ct-scroller max-h-24 min-h-[38px] flex-1 resize-none rounded-xl border border-white/10 bg-[#09090f] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
        />
        <button
          type="submit"
          aria-label="Send message"
          className="inline-flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white transition hover:bg-violet-500 disabled:opacity-45"
          disabled={!draft.trim()}
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </aside>
  );
};
