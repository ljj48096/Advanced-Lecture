/* 线性图标：统一 24 网格、1.8 描边、圆角端点 */
const PATHS = {
  overview:
    '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/>' +
    '<rect x="13.5" y="3.5" width="7" height="7" rx="2"/>' +
    '<rect x="3.5" y="13.5" width="7" height="7" rx="2"/>' +
    '<rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  lectures:
    '<path d="M4 4.8A2.8 2.8 0 0 1 6.8 2H20v17.2H6.8A2.8 2.8 0 0 0 4 22z"/>' +
    '<path d="M4 19.2A2.8 2.8 0 0 1 6.8 16H20"/>' +
    '<path d="M8 6.5h8M8 10h5"/>',
  grab:
    '<circle cx="12" cy="12" r="7"/>' +
    '<circle cx="12" cy="12" r="2.4"/>' +
    '<path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  records:
    '<rect x="3" y="4" width="18" height="5" rx="1.6"/>' +
    '<path d="M5 9v9.6A1.4 1.4 0 0 0 6.4 20h11.2a1.4 1.4 0 0 0 1.4-1.4V9"/>' +
    '<path d="M10 13h4"/>',
  logs:
    '<path d="M6 2.5h8l4 4v15H6z"/>' +
    '<path d="M14 2.5v4h4"/>' +
    '<path d="M9 12h6M9 16h4"/>',
  notify:
    '<path d="M18 9.2a6 6 0 1 0-12 0c0 5-2.2 6.3-2.2 6.3h16.4S18 14.2 18 9.2Z"/>' +
    '<path d="M10.3 19a1.9 1.9 0 0 0 3.4 0"/>',
  settings:
    '<path d="M4 7h9M18 7h2M4 17h4M12.5 17H20"/>' +
    '<circle cx="15.6" cy="7" r="2.3"/>' +
    '<circle cx="10.2" cy="17" r="2.3"/>',
  more:
    '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/>' +
    '<circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>' +
    '<circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  play:
    '<path d="M8 5.4c0-.9 1-1.5 1.8-.9l9.1 6.1c.8.5.8 1.6 0 2.1l-9.1 6.1c-.8.6-1.8 0-1.8-.9z" fill="currentColor" stroke="none"/>',
  stop:
    '<rect x="6" y="6" width="12" height="12" rx="2.6" fill="currentColor" stroke="none"/>',
  refresh:
    '<path d="M20.4 11.2A8.5 8.5 0 1 0 18 17.7"/>' +
    '<path d="M20.5 4.6v6.6h-6.6"/>',
  search:
    '<circle cx="11" cy="11" r="6.8"/>' +
    '<path d="m16.1 16.1 4.4 4.4"/>',
  filter:
    '<path d="M3.5 5h17l-6.6 7.4v5.1l-3.8 2v-7.1z"/>',
  chevronRight:
    '<path d="m9.5 6 6 6-6 6"/>',
  chevronDown:
    '<path d="m6 9.5 6 6 6-6"/>',
  close:
    '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  check:
    '<path d="m4.8 12.6 4.7 4.7L19.4 6.9"/>',
  alert:
    '<path d="M10.4 3.9 2.6 17.4A1.8 1.8 0 0 0 4.2 20h15.6a1.8 1.8 0 0 0 1.6-2.6L13.6 3.9a1.8 1.8 0 0 0-3.2 0Z"/>' +
    '<path d="M12 9v4.4"/>' +
    '<circle cx="12" cy="16.8" r=".7" fill="currentColor" stroke="none"/>',
  info:
    '<circle cx="12" cy="12" r="9"/>' +
    '<path d="M12 11v5.4"/>' +
    '<circle cx="12" cy="7.8" r=".7" fill="currentColor" stroke="none"/>',
  copy:
    '<rect x="9" y="9" width="11" height="11" rx="2.2"/>' +
    '<path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
  trash:
    '<path d="M4 6.8h16M9.2 6.8V5a1.6 1.6 0 0 1 1.6-1.6h2.4A1.6 1.6 0 0 1 14.8 5v1.8"/>' +
    '<path d="m6.3 6.8.9 12.1a2 2 0 0 0 2 1.9h5.6a2 2 0 0 0 2-1.9l.9-12.1"/>' +
    '<path d="M10.2 11v5.2M13.8 11v5.2"/>',
  clock:
    '<circle cx="12" cy="12" r="9"/>' +
    '<path d="M12 7v5.2l3.4 2"/>',
  calendar:
    '<rect x="3.2" y="5" width="17.6" height="15.8" rx="2.6"/>' +
    '<path d="M3.2 10.2h17.6M8 3v4M16 3v4"/>',
  pin:
    '<path d="M20 10.2c0 5.1-8 11.2-8 11.2s-8-6.1-8-11.2a8 8 0 1 1 16 0Z"/>' +
    '<circle cx="12" cy="10.2" r="2.5"/>',
  layers:
    '<path d="m12 3 9 4.8-9 4.8-9-4.8z"/>' +
    '<path d="m3 12.2 9 4.8 9-4.8"/>' +
    '<path d="m3 16.6 9 4.8 9-4.8"/>',
  mail:
    '<rect x="3" y="5" width="18" height="14" rx="2.6"/>' +
    '<path d="m4 7.2 8 6 8-6"/>',
  send:
    '<path d="M21 3 10.6 13.4"/>' +
    '<path d="M21 3 14.2 21l-3.6-7.6L3 10z"/>',
  shield:
    '<path d="M12 3 20 6v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z"/>' +
    '<path d="m9 12 2 2 4-4"/>',
  server:
    '<rect x="3" y="4" width="18" height="7" rx="2"/>' +
    '<rect x="3" y="13" width="18" height="7" rx="2"/>' +
    '<circle cx="7" cy="7.5" r=".7" fill="currentColor" stroke="none"/>' +
    '<circle cx="7" cy="16.5" r=".7" fill="currentColor" stroke="none"/>',
  plus:
    '<path d="M12 5v14M5 12h14"/>',
  minus:
    '<path d="M5 12h14"/>',
  eye:
    '<path d="M2.8 12S6 5.8 12 5.8 21.2 12 21.2 12 18 18.2 12 18.2 2.8 12 2.8 12Z"/>' +
    '<circle cx="12" cy="12" r="3"/>',
  eyeOff:
    '<path d="M3 3l18 18"/>' +
    '<path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 9.2 6 9.2 6a16.4 16.4 0 0 1-3.2 3.8"/>' +
    '<path d="M6.4 6.5A17.2 17.2 0 0 0 2.8 12s3.2 6 9.2 6a9.6 9.6 0 0 0 4-.9"/>' +
    '<path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  external:
    '<path d="M14 4h6v6"/>' +
    '<path d="M20 4 11 13"/>' +
    '<path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  power:
    '<path d="M12 3v8.4"/>' +
    '<path d="M6.7 6.3a8 8 0 1 0 10.6 0"/>',
  link:
    '<path d="M10 13.8a4.2 4.2 0 0 0 6 .1l2.2-2.2a4.2 4.2 0 0 0-6-6l-1.3 1.3"/>' +
    '<path d="M14 10.2a4.2 4.2 0 0 0-6-.1l-2.2 2.2a4.2 4.2 0 0 0 6 6l1.3-1.3"/>',
  book:
    '<path d="M3.5 5.4A2.4 2.4 0 0 1 5.9 3H20v15.4H5.9a2.4 2.4 0 0 0-2.4 2.4z"/>' +
    '<path d="M3.5 18.4a2.4 2.4 0 0 1 2.4-2.4H20"/>',
  bolt:
    '<path d="M13.4 2.5 4.8 13.4h6.2l-.8 8.1 8.6-10.9h-6.2z"/>',
};

export function icon(name, cls = '') {
  const body = PATHS[name] || PATHS.info;
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">` +
    body + '</svg>';
}

export const NAV_ICONS = {
  overview: 'overview',
  lectures: 'lectures',
  grab: 'grab',
  records: 'records',
  logs: 'logs',
  notify: 'notify',
  settings: 'settings',
};
