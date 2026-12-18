'use strict';
const art = {
  database:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  upload:'<path d="m7 8 5-5 5 5M12 3v12M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
  windows:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16M3 8h18"/>',
  out:'<path d="M13 4h7v7m-9 2 9-9M9 5H5a1 1 0 0 0-1 1v13h14v-4"/>',
  desk:'<rect x="3" y="3" width="7.5" height="7.5" rx="1.7"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.7"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.7"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.7"/>',
  ledger:'<path d="M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM9 3v18m4-13h3m-3 4h3"/>',
  sliders:'<path d="M3 6h3m4 0h11M3 12h11m4 0h3M3 18h6m4 0h8"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="11" cy="18" r="2"/>',
  add:'<path d="M5 12h14M12 5v14"/>',
  down:'<path d="m6 9 6 6 6-6"/>', right:'<path d="m9 5 7 7-7 7"/>', left:'<path d="m15 5-7 7 7 7"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  timer:'<path d="M10 2h4m-2 0v3m6 2 2-2M12 14l3-4"/><circle cx="12" cy="14" r="8"/>',
  skip:'<path d="M3 5v14l9-7zM13 5v14l9-7z"/>',
  check:'<path d="m5 12 4 4 10-10"/>',
  checked:'<circle cx="12" cy="12" r="9"/><path d="m8 12 2.7 2.7L16 9"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.3 15.3 5.2 5.2"/>',
  shield:'<path d="M12 2 4 5v6q0 7 8 11 8-4 8-11V5z"/><path d="m8.5 11 2.5 2.5 5-5"/>',
  book:'<path d="M5 20V5q0-2 2-2h12v14H7q-2 0-2 2t2 2h12m-1-4v4M9 8h6"/>',
  lock:'<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M7 10V8a5 5 0 0 1 10 0v2m-5 5v2"/>',
  wallet:'<path d="M19 8V5a1 1 0 0 0-1-1H6Q3 4 3 7v10q0 3 3 3h13a2 2 0 0 0 2-2v-2M4 8h15a2 2 0 0 1 2 2v2"/><rect x="14" y="12" width="7" height="4" rx="1"/>',
  receive:'<path d="M12 3v11m-4-4 4 4 4-4M4 14v4q0 2 2 2h12q2 0 2-2v-4"/>',
  refresh:'<path d="M3 4v6h6m12 10v-6h-6M4 10a8.5 8.5 0 0 1 16-2M4 16a8.5 8.5 0 0 0 16-2"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.8"/>',
  flag:'<path d="M5 21V4q3-2 7 0t7 0v10q-3 2-7 0t-7 0"/>',
  message:'<path d="M21 12a9 9 0 0 1-13 8l-5 1 1-5a9 9 0 1 1 17-4Z"/><path d="M8 11h8m-8 4h5"/>',
  document:'<path d="M6 2h8l5 5v14H6a1 1 0 0 1-1-1V3zM14 2v6h5M9 12h6m-6 4h6"/>',
  blank:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9zM9 12h6m-6 4h3"/>',
  warning:'<path d="M12 3 2 21h20zM12 9v5m0 3v.3"/>',
  person:'<circle cx="12" cy="7.5" r="3.5"/><path d="M5 20v-1a7 5 0 0 1 14 0v1"/>',
  sort:'<path d="M7 4v16m-4-4 4 4 4-4m1-11h9m-9 5h6m-6 5h3"/>',
  step:'<path d="m5 7 5 5-5 5m8-10 5 5-5 5"/>',
  list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>'
};
function icon(name,size=18) {
  return '<svg aria-hidden="true" class="ico" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">'+art[name]+'</svg>';
}
const logo = '<svg aria-hidden="true" width="39" height="39" viewBox="0 0 48 48" fill="none"><path fill="#88E4C6" d="M22 4 7 25h15z"/><path fill="#FAFCFF" d="M26 9 41 25H26z"/><path fill="#38C5A8" d="M3 29h42l-8 10H11z"/><path fill="#72E3C9" d="M3 29h19l7 10H11z"/></svg>';
