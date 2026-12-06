interface BrandLogoProps {
  compact?: boolean;
  className?: string;
}

export function BrandLogo({ compact = false, className = '' }: BrandLogoProps) {
  return (
    <div className={`inline-flex items-center gap-3 select-none ${className}`}>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-zinc-50 dark:bg-zinc-100 dark:text-zinc-950">
        <svg
          viewBox="0 0 32 32"
          fill="none"
          className="h-6 w-6"
          aria-hidden="true"
        >
          <rect
            x="5.5"
            y="5.5"
            width="21"
            height="21"
            rx="3.5"
            stroke="currentColor"
            strokeWidth="1.9"
          />
          <circle cx="16" cy="16" r="4.5" stroke="currentColor" strokeWidth="1.9" />
          <circle cx="22" cy="10" r="1.25" fill="currentColor" />
        </svg>
      </div>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Deven Jha Vault
          </span>
          <span className="mt-1 text-[11px] font-medium tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
            Personal Media Archive
          </span>
        </div>
      )}
    </div>
  );
}
