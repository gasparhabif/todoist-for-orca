// The sidebar uses a single line weight at small sizes.
const paths = {
  keyboard: 'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1M6 9h.2M10 9h.2M14 9h.2M18 9h.2M6 12h.2M10 12h.2M14 12h.2M18 12h.2M8 15.5h8',
  grip: 'M9 6h.1M15 6h.1M9 12h.1M15 12h.1M9 18h.1M15 18h.1',
  menu: 'M3 4h18v16H3z M10 4v16 M6.5 8v2',
  inbox: 'M3 14l3-9h12l3 9v5H3z M3 14h5l2 2h4l2-2h5',
  calendar: 'M4 5h16v15H4z M8 3v4 M16 3v4 M4 10h16 M8 14h2 M14 14h2',
  today: 'M4 5h16v15H4z M8 3v4 M16 3v4 M4 10h16 M11 14h2v2h-2z',
  check: 'M5 12l4 4 10-10',
  done: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M7 12l3 3 6-6',
  hash: 'M10 4L6 20M18 4l-4 16M4 9h17M3 15h17',
  plus: 'M12 4v16M4 12h16',
  back: 'M10 5l-7 7 7 7M3 12h18',
  close: 'M5 5l14 14M5 19L19 5',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2 M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2 M19 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2',
  label: 'M3 4h9l9 9-8 8L3 11z M8 8h.2v.2H8z',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l4 2',
  refresh: 'M20 9a8.5 8.5 0 0 0-15-3L3 8M3 3v5h5M4 15a8.5 8.5 0 0 0 15 3l2-2m0 5v-5h-5',
  repeat: 'M3 12V9a2 2 0 0 1 2-2h15l-3-3M21 12v3a2 2 0 0 1-2 2H4l3 3M20 7l-3 3M4 17l3-3',
  comment: 'M3 4h18v13H10l-5 4v-4H3z',
  sub: 'M5 4v11h14M15 11l4 4-4 4',
  flag: 'M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0',
  layout: 'M4 5h16v14H4zM10 5v14M15 5v14',
  list: 'M4 6h1M4 12h1M4 18h1M9 6h11M9 12h11M9 18h11',
  filter: 'M3 6h18M6 12h12M10 18h4',
  settings:
    'M3 7h4M11 7h10M3 17h10M17 17h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  link: 'M14 4h6v6M20 4L9 15M11 5H4v15h15v-7',
  logout: 'M10 4H4v16h6 M9 12h12l-4-4M21 12l-4 4',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
}
function icon(name, size = 18) {
  return (
    '<svg viewBox="0 0 24 24" width="' +
    size +
    '" height="' +
    size +
    '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    paths[name] +
    '"/></svg>'
  )
}
