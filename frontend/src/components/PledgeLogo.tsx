import { BRAND } from '../brand';

interface PledgeMarkProps {
  size?: number;
  className?: string;
}

export function PledgeMark({ size = 28, className }: PledgeMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      role="img"
      aria-label={BRAND.name}
      className={className ? `brand-svg ${className}` : 'brand-svg'}
    >
      <rect width="32" height="32" rx="8" fill="#0B7A5B" />
      <rect x="8" y="7" width="4" height="18" rx="2" fill="#FFFFFF" />
      <path
        d="M16 9h2.5a4.5 4.5 0 0 1 4.5 4.5"
        stroke="#FFFFFF"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M23 13.5a4.5 4.5 0 0 1-4.5 4.5H16"
        stroke="#8FF0CB"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

interface PledgeLogoProps {
  showTagline?: boolean;
}

export function PledgeLogo({ showTagline = false }: PledgeLogoProps) {
  return (
    <div className="brand-lockup">
      <PledgeMark size={28} />
      <span className="brand-wordmark">{BRAND.name}</span>
      {showTagline && <span className="brand-tagline">{BRAND.tagline}</span>}
    </div>
  );
}
