// Shared with the web app, so it must not import server code.
export const MAX_MESSAGE_LENGTH = 300;

export type ChatMessage = {
  id: number;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
};
