import type { SVGProps } from "react";

export function RingsMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 48 40" fill="none" aria-hidden="true" {...props}>
      <circle
        cx="17.5"
        cy="21"
        r="12.2"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <circle
        cx="30.5"
        cy="19"
        r="12.2"
        stroke="currentColor"
        strokeWidth="1.7"
      />
    </svg>
  );
}

export function Brand({ logoUrl }: { logoUrl?: string }) {
  return (
    <div className="brand">
      {logoUrl ? (
        <img src={logoUrl} alt="" className="brand-logo-img" />
      ) : (
        <RingsMark className="brand-mark" />
      )}
      <div className="brand-text">
        <span className="brand-name">ViKara</span>
        <span className="brand-sub">WEDDING</span>
      </div>
    </div>
  );
}
