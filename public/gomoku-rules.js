export const GOMOKU_SIZE = 19;
export const GOMOKU_FIELDS = GOMOKU_SIZE ** 2;
export const GOMOKU_AXES = [[1,0],[0,1],[1,1],[1,-1]];

function coordinates(index) {
  return [index % GOMOKU_SIZE, Math.floor(index / GOMOKU_SIZE)];
}

export function gomokuField(x, y) {
  if (x < 0 || y < 0 || x >= GOMOKU_SIZE || y >= GOMOKU_SIZE) return -1;
  return y * GOMOKU_SIZE + x;
}

const onBoard = cell => Number.isInteger(cell) && cell >= 0 && cell < GOMOKU_FIELDS;

export function gomokuLine(board, start, end) {
  if (![start, end].every(onBoard)) return null;
  const [x, y] = coordinates(start);
  const [endX, endY] = coordinates(end);
  const dx = endX - x;
  const dy = endY - y;
  if (![0,2].includes(Math.abs(dx)) || ![0,2].includes(Math.abs(dy)) || (!dx && !dy)) return null;
  const middle = gomokuField(x + dx / 2, y + dy / 2);
  const line = [start, middle, end].sort((a, b) => a - b);
  return line.every(cell => board[cell] === null) ? line : null;
}

// A legal triple holding both points: its two ends, or two neighbours continued past the second (else back behind the first).
export function gomokuSpan(board, first, second) {
  const direct = gomokuLine(board, first, second);
  if (direct || ![first, second].every(onBoard)) return direct;
  const [x, y] = coordinates(first);
  const [nextX, nextY] = coordinates(second);
  const dx = nextX - x;
  const dy = nextY - y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1) return null;
  return gomokuLine(board, first, gomokuField(nextX + dx, nextY + dy)) ?? gomokuLine(board, gomokuField(x - dx, y - dy), second);
}

export function gomokuOptions(board) {
  const options = [];
  for (let start = 0; start < GOMOKU_FIELDS; start += 1) {
    if (board[start] !== null) continue;
    const [x, y] = coordinates(start);
    for (const [dx, dy] of GOMOKU_AXES) {
      const line = gomokuLine(board, start, gomokuField(x + dx * 2, y + dy * 2));
      if (line) options.push(line);
    }
  }
  return options;
}

export function gomokuWins(board, color) {
  const wins = [];
  for (let index = 0; index < board.length; index += 1) {
    if (board[index] !== color) continue;
    const [x, y] = coordinates(index);
    for (const [dx, dy] of GOMOKU_AXES) {
      if (board[gomokuField(x - dx, y - dy)] === color) continue;
      const line = [];
      for (let step = 0; board[gomokuField(x + step * dx, y + step * dy)] === color; step += 1) {
        line.push(gomokuField(x + step * dx, y + step * dy));
      }
      if (line.length === 5) wins.push(line);
    }
  }
  return wins;
}
