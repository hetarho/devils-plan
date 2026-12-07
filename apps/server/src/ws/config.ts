// The WebSocket at /ws (ARCH-8): one per open app.
export const WS_CONFIG: Readonly<WsConfig> = Object.freeze({
  path: '/ws',
  /** How often the server pings each socket. */
  pingMs: 25_000,
  /** A socket that has not answered a ping for this long is dropped and its seat released. */
  deadMs: 60_000,
  /** The longest client message, in bytes. */
  maxPayload: 16 * 1024,
});

export interface WsConfig {
  path: string;
  pingMs: number;
  deadMs: number;
  maxPayload: number;
}
