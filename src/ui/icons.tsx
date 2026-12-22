const PATHS = {
  panel: 'M3 4h14v12H3zM8 4v12',
  open: 'M3 16V5h5l2 2h7v9z',
  merge: 'M6 3h6l3 3v5M6 3v14h4M14 13v6M11 16h6',
  split: 'M4 3h12v5H4zM4 12h12v5H4zM2 10h2M6 10h2M10 10h2M14 10h2M18 10h0',
  select: 'M5 3l10 7-4.5 1L8 16z',
  text: 'M4 6V4h12v2M10 4v12M7.5 16h5',
  signature: 'M2.5 13c3-1 5.500-8 7-8s-3 8-1.500 8 2-3 3.500-3 0 3 1.500 3 2-1 4-1M3 17h14',
  image: 'M3 4h14v12H3zM3 13l4-4 4 4 2-2 4 4M13 7.500h.01',
  highlight: 'M12 3l5 5-7 7H6l-1-1v-4zM3 18h14',
  undo: 'M7 4L3.500 7.500 7 11M4 7.500h8a4 4 0 010 8H8',
  redo: 'M13 4l3.500 3.500L13 11M16 7.500H8a4 4 0 000 8h4',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  fit: 'M3 4v12M17 4v12M6 10h8M8 8l-2 2 2 2M12 8l2 2-2 2',
  save: 'M4 3h10l3 3v11H4zM7 3v4h5V3M7 17v-5h6v5',
  download: 'M10 3v9M6 9l4 4 4-4M4 17h12',
  rotateLeft: 'M4 4v4h4M4.500 8a6.500 6.500 0 11-1 4',
  rotateRight: 'M16 4v4h-4M15.500 8a6.500 6.500 0 101 4',
  duplicate: 'M7 7h10v10H7zM13 7V3H3v10h4',
  delete: 'M4 6h12M8 6V4h4v2M6 6l.700 11h6.600L14 6',
  up: 'M10 16V4M5 9l5-5 5 5',
  down: 'M10 4v12M5 11l5 5 5-5',
  extract: 'M11 3H5v14h10v-5M12 8l5-5M13 3h4v4',
  close: 'M5 5l10 10M15 5L5 15',
  resize: 'M7 16l9-9M12 16l4-4',
} as const
export type IconName = keyof typeof PATHS

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />
}

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}
