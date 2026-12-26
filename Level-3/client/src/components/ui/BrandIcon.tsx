import { useId } from 'react';

export function BrandIcon({ size = 38 }: { readonly size?: number }) {
  const uid = useId();
  const bgId = `${uid}-bg`;
  const ringId = `${uid}-ring`;
  const traceId = `${uid}-trace`;

  return (
    <span
      className="brand-badge"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient
            id={bgId}
            x1="6"
            y1="4"
            x2="58"
            y2="60"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="55%" stopColor="#111d38" />
            <stop offset="100%" stopColor="#0b1220" />
          </linearGradient>
          <linearGradient
            id={ringId}
            x1="4"
            y1="4"
            x2="60"
            y2="60"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="50%" stopColor="#3b82f6" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
          <linearGradient
            id={traceId}
            x1="12"
            y1="42"
            x2="52"
            y2="20"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="52%" stopColor="#60a5fa" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
        </defs>
        <rect
          x="3"
          y="3"
          width="58"
          height="58"
          rx="16"
          fill={`url(#${bgId})`}
          stroke={`url(#${ringId})`}
          strokeWidth="3"
        />
        <path
          d="M15 41L25 29L33 36L48 19"
          stroke={`url(#${traceId})`}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15 41H24L33 47H49"
          stroke="#38bdf8"
          strokeOpacity="0.32"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="15" cy="41" r="4.5" fill="#38bdf8" />
        <circle cx="33" cy="36" r="4" fill="#60a5fa" />
        <circle cx="48" cy="19" r="5" fill="#34d399" />
        <circle cx="48" cy="19" r="2" fill="#ecfdf5" />
      </svg>
    </span>
  );
}
