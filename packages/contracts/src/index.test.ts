import { describe, expect, it } from 'vitest';
import {
  AI_BOTS,
  CONTRACTS_ENGINE,
  CONTRACTS_PACKAGE,
  clientMessageSchema,
  isAiBot,
  playerViewSchema,
  roomSettingsSchema,
  serverMessageSchema,
} from './index.ts';

describe('contracts package', () => {
  it('exports its entry point and reaches the engine package', () => {
    expect(CONTRACTS_PACKAGE).toBe('contracts');
    expect(CONTRACTS_ENGINE).toBe('engine');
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
    expect(AI_BOTS.map((b) => b.id)).toEqual(['ai-jev', 'ai-pplx', 'ai-liquid']);
    expect(isAiBot('ai-pplx')).toBe(true);
    expect(isAiBot('expert')).toBe(false);
  });
});
