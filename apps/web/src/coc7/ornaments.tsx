const heads = [
  // a felt hat
  <>
    <path
      fill="#2a2118"
      d="M25 34c-8-1-14-3-14-5 0-3 6-5 13-6 1-9 5-17 10-17 3 0 5 2 8 2s5-2 8-2c5 0 9 8 10 17 7 1 13 3 13 6 0 2-6 4-14 5v6c0 14-8 26-17 26S25 54 25 40Z"
    />
    <path fill="#1a140e" d="M24 30q18 5 36 0l-1-5q-17 4-34 0Z" />
    <path fill="none" stroke="#6b5a3f" d="M36 12q2 8 0 14M50 14q-2 7 0 12" />
  </>,
  // a cloche and bobbed hair
  <>
    <path
      fill="#2a2118"
      d="M20 40C17 20 28 9 42 9s25 11 22 31l4 5q-3 3-7 2c1 7 1 12-2 16-3-1-4-4-4-8-3 7-8 11-13 11s-10-4-13-11c0 4-1 7-4 8-3-4-3-9-2-16q-4 1-7-2Z"
    />
    <path fill="#1a140e" d="M21 34q21 8 42 0l1 6q-22 9-44 0Z" />
    <path fill="none" stroke="#6b5a3f" d="M54 33q7-9 4-15q-6 4-4 15" />
  </>,
  // bareheaded, with spectacles
  <>
    <path
      fill="#2a2118"
      d="M25 36c-1-16 5-25 18-25 12 0 18 9 16 25 2 0 2 8-1 9-2 12-8 21-16 21s-14-9-16-21c-3-1-3-9-1-9Z"
    />
    <path
      fill="#1a140e"
      d="M25 36c-3-17 5-28 18-28 12 0 19 9 16 28-2-8-6-12-9-14-7 4-15 4-21 3-2 3-3 6-4 11Z"
    />
    <g fill="none" stroke="#6b5a3f" strokeWidth="1.3">
      <circle cx="35" cy="40" r="5.5" />
      <circle cx="49" cy="40" r="5.5" />
      <path d="M40.5 39q1.5-1 3 0M29.5 39l-4-1M54.5 39l4-1" />
    </g>
  </>,
];
/** Stands in for an investigator's photograph; the same file always shows the same one. */
export function Portrait({ id }: { id: string }) {
  return (
    <svg viewBox="0 0 84 106" aria-hidden="true">
      <path fill="#2a2118" d="M6 106c1-20 12-27 27-31l2-14h14l2 14c15 4 26 11 27 31Z" />
      <path fill="#57472f" d="m34 76 8 12 8-12 3 2-9 28h-4l-9-28Z" />
      {heads[parseInt(id.slice(0, 6), 16) % heads.length || 0]}
    </svg>
  );
}
