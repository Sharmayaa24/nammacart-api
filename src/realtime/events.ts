/**
 * Socket.IO event names shared by the API and both front-ends (keep in sync with
 * nammacart-web/src/lib/realtime/events.ts and nammacart-admin/src/lib/realtime/events.ts).
 */
export const EVENTS = {
  /** server → client: a notification row was created for you ({ notification }) */
  notificationNew: 'notification:new',
  /** server → client: many notifications were created at once (broadcast) — refetch */
  notificationRefresh: 'notification:refresh',
  /** server → client: { conversationId, message, preview } */
  chatMessage: 'chat:message',
  /** server → client: { conversationId, side, readAt } */
  chatRead: 'chat:read',
  /** both ways: client sends { conversationId }; server relays { conversationId, side, name } */
  chatTyping: 'chat:typing',
  /** server → client: a support ticket got a new message ({ ticketId, message }) */
  supportMessage: 'support:message',
  /** server → client: this login session ended ({ reason: 'logout' | 'reuse' | 'idle' }) — log out now */
  sessionEnded: 'session:ended',
} as const;

export const rooms = {
  user: (id: string) => `user:${id}`,
  role: (role: string) => `role:${role}`,
  admins: 'role:SUPER_ADMIN',
  /** all sockets of one login session (refresh-token family) */
  session: (familyId: string) => `session:${familyId}`,
};
