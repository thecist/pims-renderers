const paths = {
  nodes:'M2 3h7v6H2zM15 3h7v6h-7zM8 16h8v6H8zM5 9v3h14V9m-7 3v4',
  online:'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6 6 0 0 1 8 0M12 20v.1',
  offline:'M3 3l18 18M2 8q1-1 3-2m4-1q7-1 13 3M5 12l3-2m5-1q3 0 6 3M8 16q2-2 5-1M12 20v.1',
  plus:'M12 5v14M5 12h14',
  search:'M21 21l-5-5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z',
  down:'m6 9 6 6 6-6', right:'m9 6 6 6-6 6', arrow:'M4 12h16m-6-6 6 6-6 6',
  menu:'M4 6h16M4 12h16M4 18h16', close:'M6 6l12 12M18 6 6 18',
  check:'m5 12 4 4L19 6',
  verified:'m12 2 2.8 1.6 3.2.3 1.2 3 2.3 2.3-.6 3.2.6 3.2-2.6 2-1.5 2.9-3.2.2-2.2 1.4-2.8-1.7-3.2-.3-1.2-3-2.3-2.3.6-3.2-.6-3.2 2.6-2 1.5-2.9 3.2-.2Z M8.5 12l2.3 2.3 4.7-5',
  clock:'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0ZM12 6.5V12l3.5 2.2',
  tag:'M3 4v7l9.5 9.5a1.8 1.8 0 0 0 2.5 0l5.5-5.5a1.8 1.8 0 0 0 0-2.5L11 3H4a1 1 0 0 0-1 1ZM8 7a1 1 0 1 0 0 2 1 1 0 1 0 0-2',
  box:'m3 7 9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5m-9 5v10m-4.5-17.5 9 5',
  cpu:'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM9 9h6v6H9zM9 2v3m6-3v3m0 14v3m-6-3v3M2 9h3m-3 6h3m14 0h3m-3-6h3',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v3q0 2 2 2h12q2 0 2-2v-3',
  help:'M21.5 12a9.5 9.5 0 1 0-19 0 9.5 9.5 0 1 0 19 0ZM9 9a3 3 0 1 1 4.5 2.6q-1.5.9-1.5 2.2M12 17v.1',
  info:'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0ZM12 11v5M12 7.5v.1',
  pencil:'m4 16-1 5 5-1L20.5 7.5a2 2 0 0 0 0-3L19 3a2 2 0 0 0-3 0z M14 5l5 5',
  merge:'M6 8V20m-4-9 4-4 4 4M6 4v4m12 10V15c0-5-12-1-12-8m14 13a2 2 0 1 0-4 0 2 2 0 1 0 4 0Z',
  code:'m7 6-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  book:'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14',
  copy:'M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1',
  trash:'M3 6h18M9 6V3h6v3M6 7l1 14h10l1-14M10 10v7m4-7v7',
  reset:'M3 4v6h6M3.5 10a8.5 8.5 0 1 1 2 8',
  play:'M6 4v16l14-8z', enter:'M20 5v7H4m5-5-5 5 5 5',
  input:'M4 5h16M4 12h9M4 19h13', output:'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4 3 3-3 3m6 0h4',
  sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 1 4 0 2 2 0 1 1-4 0Zm6 10a2 2 0 1 1 4 0 2 2 0 1 1-4 0Z',
  alert:'M10.5 4q1.5-2.5 3 0l8 14q1.4 2.5-1.5 2.5H4Q1 20.5 2.5 18ZM12 9v4m0 3.5v.1',
  history:'M3 4v6h6M3.5 10a8.5 8.5 0 1 1 2 8M12 7v5l3 1.5',
  trace:'M4 5h2m4 0h10M4 12h2m4 0h10M4 19h2m4 0h10',
  braces:'M9 3H7q-2 0-2 3v3q0 3-3 3 3 0 3 3v3q0 3 2 3h2M15 3h2q2 0 2 3v3q0 3 3 3-3 0-3 3v3q0 3-2 3h-2',
  file:'M14 2H5v20h14V7Zm0 0v5h5M9 12h6m-6 4h6'
};
function icon(name, size=17) {
  return '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="'+
    (name==='play'?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
}
