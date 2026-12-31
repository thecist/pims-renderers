const paths = {
  file: 'M6 3h8l5 5v13H6z M14 3v6h5 M9 13h7 M9 17h5',
  plus: 'M12 5v14M5 12h14',
  search: 'M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M16 15l5 6',
  chevron: 'm7 10 5 5 5-5',
  swap: 'm8 9 4-4 4 4m-8 6 4 4 4-4',
  star: 'm12 3 2.9 5.95 6.6 1-4.8 4.6 1.15 6.5L12 18l-5.9 3.05 1.2-6.5-4.8-4.6 6.6-1z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  settings: 'M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6',
  close: 'M5 5l14 14M19 5 5 19',
  refresh: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
  history: 'M3 10a9 9 0 1 1 1 7M3 4v6h6M12 7v5l3 2',
  down: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  side: 'M3 5h18v14H3zM9 5v14',
  cloud: 'M6 18a5 5 0 1 1 1-10 6 6 0 0 1 11 2 4 4 0 1 1 0 8z',
  laptop: 'M4 5h16v12H4zM2 20h20',
  users:
    'M15 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 4a4 4 0 0 1 0 7M18 14q4 0 4 6',
  order: 'M8 6h12M4 6h.1M8 12h12M4 12h.1M8 18h12M4 18h.1',
  expand: 'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
  pen: 'M4 20l5-1 12-12-4-4L5 15zM14 6l4 4',
  copy: 'M9 9h11v12H9zM5 16H3V3h12v2',
  book: 'M5 4h14v16H5zM9 4v16M12 9h4',
  terminal: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
  sticky: 'M4 4h16v11l-5 5H4zM15 20v-5h5',
  dots: 'M5 12h.2M12 12h.2M19 12h.2'
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(ns, 'svg'),
    p = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  p.setAttribute('d', paths[name] ?? paths.file);
  if (name === 'dots') p.setAttribute('stroke-width', '3');
  svg.append(p);
  return svg;
}
