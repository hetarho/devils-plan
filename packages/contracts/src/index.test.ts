import { ENGINE_PACKAGE } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import {
  AI_BOTS,
  CONTRACTS_ENGINE,
  CONTRACTS_PACKAGE,
  aiBotSchema,
  clientMessageSchema,
  isAiBot,
  playerViewSchema,
  roomSettingsSchema,
  serverMessageSchema,
} from './index.ts';

describe('contracts package', () => {
  it('exports its entry point and reaches the engine package', () => {
    expect(CONTRACTS_PACKAGE).toBe('contracts');
    expect(CONTRACTS_ENGINE).toBe(ENGINE_PACKAGE);
  });
});

describe('admin and AI message contracts', () => {
  const device = 'a'.repeat(20);
  const token = 'A'.repeat(43);
  const client = (m: unknown) => clientMessageSchema.safeParse(m).success;
  const server = (m: unknown) => serverMessageSchema.safeParse(m).success;

  it('accepts and refuses client messages', () => {
    expect(client({ type: 'hello', deviceId: device, version: 'v', admin: token })).toBe(true);
    expect(client({ type: 'hello', deviceId: device, version: 'v' })).toBe(true);
    expect(client({ type: 'hello', deviceId: device, version: 'v', admin: 'short' })).toBe(false);
    expect(client({ type: 'admin.login', password: 'x' })).toBe(true);
    expect(client({ type: 'admin.login', password: '' })).toBe(false);
    expect(client({ type: 'admin.login', password: 'x'.repeat(129) })).toBe(false);
    expect(client({ type: 'admin.logout' })).toBe(true);
    expect(client({ type: 'visibility', state: 'hidden' })).toBe(true);
    expect(client({ type: 'visibility', state: 'gone' })).toBe(false);
    expect(client({ type: 'room.botLevel', slot: 2, difficulty: 'ai-jev' })).toBe(true);
    expect(client({ type: 'room.botLevel', difficulty: 'expert' })).toBe(true);
    expect(client({ type: 'room.botLevel', difficulty: 'ai-nope' })).toBe(false);
    expect(client({ type: 'room.start', botAi: 'ai-liquid' })).toBe(true);
    expect(client({ type: 'room.start', botAi: 'gpt' })).toBe(false);
    // Steps and the older names are requested; anything else is refused (GAMES-21, PLAY-14).
    for (const difficulty of ['1', '5', 'easy', 'normal', 'hard']) {
      expect(client({ type: 'room.start', difficulty })).toBe(true);
      expect(client({ type: 'room.replay', difficulty })).toBe(true);
    }
    for (const difficulty of ['0', '6', 'random', 'expert']) {
      expect(client({ type: 'room.start', difficulty })).toBe(false);
      expect(client({ type: 'room.replay', difficulty })).toBe(false);
    }
    expect(client({ type: 'room.start', bots: ['ai-jev', 'hard', 'beginner'] })).toBe(true);
    // Observe mode is an optional boolean; a start without it still parses (ADMIN-7).
    expect(client({ type: 'room.start', game: 'boundary', observe: true })).toBe(true);
    expect(client({ type: 'room.start', game: 'boundary' })).toBe(true);
    expect(client({ type: 'room.start', observe: 'yes' })).toBe(false);
    expect(client({ type: 'room.start', bots: [] })).toBe(true);
    expect(client({ type: 'room.start', bots: Array(15).fill('normal') })).toBe(true);
    expect(client({ type: 'room.start', bots: Array(16).fill('normal') })).toBe(false);
    expect(client({ type: 'room.start', bots: ['gpt'] })).toBe(false);
  });

  it('accepts admin.closeRoom and closed with a room code and an optional fault reason (ADMIN-6, ARCH-8)', () => {
    expect(client({ type: 'admin.closeRoom', room: '123456' })).toBe(true);
    expect(client({ type: 'admin.closeRoom' })).toBe(false);
    expect(server({ type: 'closed', room: '123456' })).toBe(true);
    expect(server({ type: 'closed' })).toBe(false);
    expect(server({ type: 'closed', room: '123456', reason: 'fault' })).toBe(true);
    expect(server({ type: 'closed', room: '123456', reason: 'admin' })).toBe(false);
  });

  it('accepts botSeats on room settings and refuses an unknown value', () => {
    const base = {
      title: 't',
      games: [],
      difficulty: 'normal',
      rounds: 1,
      capacity: 4,
      startingPieces: 1,
    };
    expect(roomSettingsSchema.safeParse({ ...base, botSeats: ['ai-jev', 'easy'] }).success).toBe(
      true,
    );
    expect(roomSettingsSchema.safeParse({ ...base, botSeats: ['nope'] }).success).toBe(false);
    expect(
      roomSettingsSchema.safeParse({ ...base, botSeats: Array(16).fill('easy') }).success,
    ).toBe(false);
  });

  it('accepts observe on room settings as an optional boolean', () => {
    const base = {
      title: 't',
      games: [],
      difficulty: 'normal',
      rounds: 1,
      capacity: 4,
      startingPieces: 1,
    };
    expect(roomSettingsSchema.safeParse({ ...base, observe: true }).success).toBe(true);
    expect(roomSettingsSchema.safeParse(base).success).toBe(true);
    expect(roomSettingsSchema.safeParse({ ...base, observe: 1 }).success).toBe(false);
  });

  it('accepts server messages and keeps old ones valid', () => {
    expect(server({ type: 'welcome', version: 'v', deviceId: device })).toBe(true);
    expect(server({ type: 'welcome', version: 'v', deviceId: device, admin: true })).toBe(true);
    expect(server({ type: 'admin', admin: true, token })).toBe(true);
    expect(server({ type: 'admin', admin: false })).toBe(true);
    expect(server({ type: 'notice', text: 'AI 키 없음 — 기본 봇으로 둠' })).toBe(true);
    expect(server({ type: 'notice', text: '' })).toBe(false);
  });

  it('accepts botAi on player views and room settings', () => {
    expect(playerViewSchema.safeParse({ botAi: 'nope' }).success).toBe(false);
    expect(roomSettingsSchema.safeParse({ botAi: 'nope' }).success).toBe(false);
    expect(AI_BOTS.map((b) => [b.id, b.api])).toEqual([
      ['ai-pplx', 'decision'],
      ['ai-jev', 'decision'],
      ['ai-deepseek', 'chat'],
      ['ai-qwen', 'chat'],
      ['ai-liquid', 'decision'],
    ]);
    for (const bot of AI_BOTS) expect(aiBotSchema.safeParse(bot.id).success).toBe(true);
    // Stored choices from before the chat models still parse.
    for (const old of ['ai-jev', 'ai-pplx', 'ai-liquid']) expect(isAiBot(old)).toBe(true);
    for (const value of ['ai-qwen', 'ai-deepseek'])
      expect(roomSettingsSchema.safeParse({ botAi: value }).success).toBe(
        roomSettingsSchema.safeParse({ botAi: 'ai-jev' }).success,
      );
    expect(isAiBot('ai-pplx')).toBe(true);
    expect(isAiBot('expert')).toBe(false);
  });
});
