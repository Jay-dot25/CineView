/**
 * Inline geometric icons.
 *
 * Hand-drawn on a 24x24 grid with a 1.5px stroke and miter joins to match the
 * architectural radii. These are part of this codebase rather than a package:
 * no icon library is installed, no glyph is filled or branded, and each icon
 * carries exactly one meaning.
 */

type IconProps = {
  size?: number;
  className?: string;
  /** Icons are decorative by default; pass a title when meaningful. */
  title?: string;
};

function base({ size = 16, className, title }: IconProps) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none" as const,
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "square" as const,
    strokeLinejoin: "miter" as const,
    className,
    role: title ? ("img" as const) : undefined,
    "aria-hidden": title ? undefined : true,
    "aria-label": title,
    focusable: false as const,
  };
}

export function PinIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M12 21s6.5-6.1 6.5-11a6.5 6.5 0 1 0-13 0C5.5 14.9 12 21 12 21Z" />
      <circle cx="12" cy="10" r="2.4" />
    </svg>
  );
}

export function SearchIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5 21 21" />
    </svg>
  );
}

export function ChevronLeftIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M15 5 8 12l7 7" />
    </svg>
  );
}

export function ChevronRightIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

export function CloseIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function CubeIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M12 3 3.5 7.6v8.8L12 21l8.5-4.6V7.6L12 3Z" />
      <path d="M3.5 7.6 12 12.2l8.5-4.6M12 12.2V21" />
    </svg>
  );
}

export function SeatIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M7 10V6.5A1.5 1.5 0 0 1 8.5 5h7A1.5 1.5 0 0 1 17 6.5V10" />
      <path d="M6 10h12v7H6z" />
      <path d="M8 17v2M16 17v2" />
    </svg>
  );
}

export function PlayIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M8 5.5 18 12 8 18.5Z" />
    </svg>
  );
}

export function PauseIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M9 5v14M15 5v14" />
    </svg>
  );
}

export function SoundOnIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4 9h3l4-3.5v13L7 15H4z" />
      <path d="M15 9.2a4 4 0 0 1 0 5.6" />
    </svg>
  );
}

export function SoundOffIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4 9h3l4-3.5v13L7 15H4z" />
      <path d="M15.5 9.5l4 5M19.5 9.5l-4 5" />
    </svg>
  );
}

export function UndoIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M9 7H5v-4" />
      <path d="M5.5 7.2A8 8 0 1 1 12 20" />
    </svg>
  );
}

export function GridIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
    </svg>
  );
}

export function LayersIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M12 3 3 8l9 5 9-5-9-5Z" />
      <path d="m3 13 9 5 9-5" />
    </svg>
  );
}

export function RefreshIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20 4v4.5h-4.5" />
    </svg>
  );
}

export function TrashIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
    </svg>
  );
}

export function ClockIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3.2 2" />
    </svg>
  );
}

export function ExpandIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5" />
    </svg>
  );
}

export function CollapseIcon(p: IconProps) {
  return (
    <svg {...base(p)}>
      <path d="M9 4v5H4M15 20v-5h5M15 4v5h5M9 20v-5H4" />
    </svg>
  );
}
