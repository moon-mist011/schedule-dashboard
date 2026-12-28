// 天気アイコン（線画SVG）。雨は傘マーク。

const PATHS = {
  sunny: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8"/>',
  cloudy: '<path d="M6.5 18.5h10.2a4.3 4.3 0 0 0 .8-8.5 6 6 0 0 0-11.4 1.3 3.9 3.9 0 0 0 .4 7.2Z"/>',
  rain: '<path d="M12 3a8 8 0 0 1 8 8H4a8 8 0 0 1 8-8Z"/><path d="M12 11v6.2a2.6 2.6 0 0 0 5.2 0"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M12 3l-2.4 2.6M12 3l2.4 2.6M12 21l-2.4-2.6M12 21l2.4-2.6"/>',
  thunder: '<path d="M6.8 15.5h9.6a4 4 0 0 0 .7-7.9 5.6 5.6 0 0 0-10.7 1.2 3.6 3.6 0 0 0 .4 6.7Z"/><path d="M12.6 14.5 10 19h2.4l-1.2 3.4 4-5h-2.6l1.4-2.9Z" fill="currentColor" stroke="none"/>',
  unknown: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.6 2.6 0 1 1 3.4 2.4c-.6.3-.9.8-.9 1.6"/><circle cx="12" cy="17" r="0.6" fill="currentColor"/>',
};

export function weatherIcon(kind, label) {
  const path = PATHS[kind] || PATHS.unknown;
  const title = label ? `<title>${label}</title>` : '';
  return `<svg class="wx-icon wx-icon-${kind}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${label || ''}">${title}${path}</svg>`;
}
