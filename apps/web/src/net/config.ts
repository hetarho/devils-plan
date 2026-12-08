// Tunable numbers of the socket client and the version reload, read by name.

export interface NetConfig {
  wsPath: string;
  reconnectBaseMs: number;
  reconnectMaxMs: number;
  reloadGuardMs: number;
  roomListPollMs: number;
  requestTimeoutMs: number;
  livenessPingMs: number;
  livenessReplyMs: number;
  connectTimeoutMs: number;
}

export const NET_CONFIG: Readonly<NetConfig> = Object.freeze({
  /** The WebSocket path the server and the Vite dev proxy share (ARCH-8). */
  wsPath: '/ws',
  /** The first reconnect delay after a drop; each further attempt doubles it. */
  reconnectBaseMs: 500,
  /** The longest reconnect delay. */
  reconnectMaxMs: 10_000,
  /** A tab reloads for a new version at most once in this window, so a lagging static rollout cannot loop it. */
  reloadGuardMs: 5 * 60 * 1000,
  /** The room list refreshes over HTTP this often while it is shown (legacy ROOM_LIST_POLL_MS). */
  roomListPollMs: 1200,
  /** An HTTP room request gives up after this long. */
  requestTimeoutMs: 6500,
  /** An open socket sends `ping` this long after the last server message (PLAY-15). */
  livenessPingMs: 5_000,
  /** A socket that answers nothing this long after a `ping` or a `check()` is dropped (PLAY-15). */
  livenessReplyMs: 5_000,
  /** A socket that has not delivered `welcome` this long after its creation is dropped and retried. */
  connectTimeoutMs: 10_000,
});
