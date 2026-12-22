const faces = [
  <path d="M2 9 7 3h10l5 6-10 12Z" />,
  <path d="M6 5h12l4 13H2Z" />,
  <path d="M12 2 22 8v8l-10 6-10-6V8Z" />,
  <circle cx="12" cy="12" r="9" />,
  <path d="M17 8l3-3-1-3 2-1 2 4-5 5a9 9 0 1 1-1-2Z" />,
] as const;

const marks = {
  mask: (
    <path
      fillRule="evenodd"
      d="M2 6c4-2 7 0 10 2 3-2 6-4 10-2l-1 8-5 4-4-3-4 3-5-4Zm3 3 1 4 4-1Zm14 0-5 3 4 1Z"
    />
  ),
  score: <path d="m12 1 3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1Z" />,
  piece: <path fillRule="evenodd" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm0 4-4 6 4 6 4-6Z" />,
  pawn: <path d="M12 2a5 5 0 0 1 2 9l2 5 3 2v3H5v-3l3-2 2-5a5 5 0 0 1 2-9Z" />,
  lead: <path d="m3 5 5 4 4-6 4 6 5-4-2 12H5Zm2 14h14v3H5Z" />,
  peek: (
    <path
      fillRule="evenodd"
      d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Zm11-4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"
    />
  ),
  swap: <path d="m16 2 7 6-7 6v-4H2V6h14ZM8 22l-7-6 7-6v4h14v4H8Z" />,
  arrow: <path d="M1 9h11V3l11 9-11 9v-6H1Z" />,
  check: <path d="m3 12 5 5L21 4l2 3L8 22l-7-7Z" />,
  tray: <path fillRule="evenodd" d="M1 5h22v14H1Zm4 4v6h14V9Z" />,
  bin: <path d="M8 4V2h8v2h5v3H3V4Zm-3 5h14l-2 13H7Z" />,
} as const;

export function GemSign({
  mark,
  className = '',
  kind = 0,
}: {
  mark: keyof typeof marks | 'stone';
  className?: string;
  kind?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      className={`gem-sign ${className}`.trim()}
      viewBox="0 0 24 24"
      fill="currentColor"
      data-mark={mark}
      data-stone={mark === 'stone' ? kind : undefined}
    >
      {mark === 'stone' ? faces[kind] : marks[mark]}
    </svg>
  );
}
