/** A refused request with the legacy HTTP status and Korean message; `code` marks gameplay rejections. */
export class RoomError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'RoomError';
    this.status = status;
    this.code = code;
  }
}

/** Throws a RoomError unless the condition holds (the legacy `need`). */
export function need(
  condition: unknown,
  status: number,
  message: string,
  code?: string,
): asserts condition {
  if (!condition) throw new RoomError(status, message, code);
}
