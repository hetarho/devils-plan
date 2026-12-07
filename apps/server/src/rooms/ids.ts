import { randomBytes, randomInt } from 'node:crypto';
import type { Ids } from './ports.ts';

/** The legacy identifiers: six-digit codes, 18-hex player IDs and 48-hex seat tokens. */
export const cryptoIds: Ids = {
  roomCode: () => randomInt(100000, 1000000).toString(),
  playerId: () => randomBytes(9).toString('hex'),
  seatToken: () => randomBytes(24).toString('hex'),
};
