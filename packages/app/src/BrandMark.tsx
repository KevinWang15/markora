/** The Markora application mark, matching the packaged window icon. */
export function BrandMark({ size = 22 }: Readonly<{ size?: number }>) {
  return <svg aria-hidden="true" className="app-brand-mark" focusable="false" height={size} viewBox="0 0 256 256" width={size}>
    <defs>
      <linearGradient id="app-brand-surface" x1="32" y1="22" x2="226" y2="238" gradientUnits="userSpaceOnUse">
        <stop stopColor="#ef8c61" />
        <stop offset="1" stopColor="#c95232" />
      </linearGradient>
    </defs>
    <rect width="256" height="256" rx="58" fill="url(#app-brand-surface)" />
    <path d="M170 66h4v41.7h-4L143 145.2l-2.5 2.5-15-20.9 2.5-2.5L170 66Z" fill="#ffd9c8" />
    <path d="M56 190V66h30l57 79.2L128 166l-42-58.3V190H56Z" fill="#ffffff" />
    <path d="M170 66h30v124h-30V66Z" fill="#ffffff" />
  </svg>;
}
