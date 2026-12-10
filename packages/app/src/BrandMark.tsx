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
    <path d="M56 190V66l72 68 72-68v124h-28v-61l-44 42-44-42v61H56Z" fill="#fff" />
    <path d="m128 116 18 17-18 39-18-39 18-17Z" fill="#fff" />
  </svg>;
}
