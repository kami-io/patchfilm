const paths = {
  star: 'M12 2.8l2.8 5.9 6.5 1-4.7 4.5 1.1 6.5L12 17.6l-5.7 3.1 1.1-6.5-4.7-4.5 6.5-1z',
  external: 'M6 18 18 6M6 6h12v12',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  down: 'm6 9 6 6 6-6',
  right: 'M4 12h16m-6-6 6 6-6 6',
  book: 'M12 6C9 4 5 4 2 4v15c3 0 7 0 10 2 3-2 7-2 10-2V4c-3 0-7 0-10 2v15',
  gallery: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  diff: 'M4 7h8M8 3v8m4 6h8M4 21l16-18',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  folder: 'M2 19V5h7l3 3h8v4M2 19l3-8h17l-3 8z',
  copy: 'M9 8h11v13H9zM15 5V3H4v13h2',
  paste: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM9 12h6m-6 4h4',
  terminal: 'M4 6l6 6-6 6m8 0h8',
  play: 'M6 4 20 12 6 20z',
  pause: 'M6 4h3v16H6zM15 4h3v16h-3z',
  loop: 'M3 11V9a3 3 0 0 1 3-3h14m-4-4 4 4-4 4m5 3v2a3 3 0 0 1-3 3H4m4-4-4 4 4 4',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  shrink: 'M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6',
  close: 'M5 5l14 14M5 19 19 5',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  picture: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M15 9h1',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h5',
  text: 'M4 6h16M4 12h16M4 18h10',
  film: 'M2 4h20v16H2zM6 4v16M18 4v16M2 9h4m-4 6h4m12 0h4m-4-6h4M6 12h12',
}

export function icon(name) {
  const within = ['pause', 'play'].includes(name)
  return `<i data-icon="${name}" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="${within ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg></i>`
}
