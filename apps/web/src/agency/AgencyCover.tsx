/** Cover composition: one oversized triangle bleeding off the page over radiating lines. */
export function AgencyCover() {
  const rays = Array.from({ length: 96 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 96;
    return `M230 470L${(230 + Math.cos(a) * 1600).toFixed(0)} ${(470 + Math.sin(a) * 1600).toFixed(0)}`;
  }).join("");
  return (
    <svg viewBox="0 0 700 720" preserveAspectRatio="xMinYMax slice" aria-hidden="true">
      <path d={rays} stroke="#c8102e" strokeOpacity=".2" strokeWidth="1.2" />
      <path d="M230 46 660 740H-200Z" fill="#c8102e" />
    </svg>
  );
}
