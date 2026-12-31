import React from 'react'

function Svg({ size = 17, children, ...rest }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const WhaleIcon = p => (
  <Svg {...p}>
    <path d="M3 13c0-4.4 3.8-8 9-8 4.4 0 8 2.8 8 7 0 2.5-1.5 4.6-4 5.5H8.5C5.2 17.5 3 15.8 3 13Z" />
    <path d="M19.5 11.5c1.5-.3 2.5-1.5 2.5-3.2-1.6.1-2.8.8-3.3 1.7" />
    <path d="M12 5V2.5M10 3.5 12 2l2 1.5" />
    <circle cx="8.5" cy="11.5" r="1" fill="currentColor" stroke="none" />
  </Svg>
)

export const HomeIcon = p => (
  <Svg {...p}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V20h14V9.5" />
    <path d="M9.5 20v-6h5v6" />
  </Svg>
)

export const SparkleIcon = p => (
  <Svg {...p}>
    <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
    <path d="M19 3v3M17.5 4.5h3" />
  </Svg>
)

export const BrainIcon = p => (
  <Svg {...p}>
    <path d="M9.5 4a3.5 3.5 0 0 0-3.3 4.6A3.5 3.5 0 0 0 5 15a3.5 3.5 0 0 0 4.5 4.5V4Z" />
    <path d="M14.5 4a3.5 3.5 0 0 1 3.3 4.6A3.5 3.5 0 0 1 19 15a3.5 3.5 0 0 1-4.5 4.5V4Z" />
  </Svg>
)

export const ChannelsIcon = p => (
  <Svg {...p}>
    <path d="M21 12a8 8 0 0 1-8 8H6l-3 2 1-4.2A8 8 0 1 1 21 12Z" />
    <path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" />
  </Svg>
)

export const MediaPhoneIcon = p => (
  <Svg {...p}>
    <rect x="4" y="4" width="10" height="16" rx="2" />
    <path d="M8.5 17h1" />
    <path d="M17 7h3v10h-3" />
    <circle cx="9" cy="10" r="1.5" />
  </Svg>
)

export const SystemIcon = p => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1" />
  </Svg>
)

export const SearchIcon = p => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.8-3.8" />
  </Svg>
)

export const RefreshIcon = p => (
  <Svg {...p}>
    <path d="M20 11a8 8 0 1 0 2 5.3" />
    <path d="M20 4v7h-7" />
  </Svg>
)

export const SunIcon = p => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Svg>
)

export const MoonIcon = p => (
  <Svg {...p}>
    <path d="M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5Z" />
  </Svg>
)

export const MonitorIcon = p => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </Svg>
)

export const SaveIcon = p => (
  <Svg {...p}>
    <path d="M5 4h11l3 3v13H5V4Z" />
    <path d="M8 4v5h7V4M8 20v-6h8v6" />
  </Svg>
)

export const PlusIcon = p => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
)

export const TrashIcon = p => (
  <Svg {...p}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
  </Svg>
)

export const CheckIcon = p => (
  <Svg {...p}>
    <path d="M5 12.5 9.5 17 19 7.5" />
  </Svg>
)

export const CloseIcon = p => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
)

export const ChevronDownIcon = p => (
  <Svg {...p}>
    <path d="m6 9 6 6 6-6" />
  </Svg>
)

export const PlayIcon = p => (
  <Svg {...p}>
    <polygon points="7,5 19,12 7,19" />
  </Svg>
)

export const PauseIcon = p => (
  <Svg {...p}>
    <rect x="6" y="5" width="4" height="14" rx="1" />
    <rect x="14" y="5" width="4" height="14" rx="1" />
  </Svg>
)

export const ShieldIcon = p => (
  <Svg {...p}>
    <path d="M12 3 4 6.5V12c0 4.6 3.4 7.8 8 9 4.6-1.2 8-4.4 8-9V6.5L12 3Z" />
  </Svg>
)

export const BookIcon = p => (
  <Svg {...p}>
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z" />
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
  </Svg>
)

export const CompassIcon = p => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <polygon points="15.5,8.5 13.5,13.5 8.5,15.5 10.5,10.5" />
  </Svg>
)

export const ExternalIcon = p => (
  <Svg {...p}>
    <path d="M14 4h6v6M20 4l-9 9M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6" />
  </Svg>
)

export const UploadIcon = p => (
  <Svg {...p}>
    <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />
  </Svg>
)

export const DownloadIcon = p => (
  <Svg {...p}>
    <path d="M12 4v12M7 11l5 5 5-5M4 20h16" />
  </Svg>
)
