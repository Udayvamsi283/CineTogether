import { create } from 'zustand';
import type { ChatMessage, ReactionBurst } from '@cinetogether/shared';

interface ChatStoreState {
  messages: ChatMessage[];
  unreadCount: number;
  reactions: ReactionBurst[];

  setMessages: (messages: ChatMessage[]) => void;
  appendMessage: (message: ChatMessage, chatVisible: boolean) => void;
  markRead: () => void;
  pushReaction: (reaction: ReactionBurst) => void;
  pruneReaction: (id: string) => void;
  clearChat: () => void;
}

export const useChatStore = create<ChatStoreState>((set) => ({
  messages: [],
  unreadCount: 0,
  reactions: [],

  setMessages: (messages) => set({ messages }),

  appendMessage: (message, chatVisible) =>
    set((s) => {
      if (s.messages.some((m) => m.id === message.id)) {
        return s;
      }
      const next = [...s.messages, message].slice(-200);
      return {
        messages: next,
        unreadCount: chatVisible || message.kind === 'system' ? s.unreadCount : s.unreadCount + 1,
      };
    }),

  markRead: () => set({ unreadCount: 0 }),

  pushReaction: (reaction) =>
    set((s) => ({
      reactions: [...s.reactions, reaction].slice(-12),
    })),

  pruneReaction: (id) =>
    set((s) => ({
      reactions: s.reactions.filter((r) => r.id !== id),
    })),

  clearChat: () => set({ messages: [], unreadCount: 0, reactions: [] }),
}));
