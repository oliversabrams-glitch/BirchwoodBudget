/** Sidebar items, in order, with the mock-up's SVG icon paths (24x24 viewBox, stroke icons). */
export const NAV_ITEMS = [
  { href: '/', label: 'Home', icon: 'M4 11l8-7 8 7v9H4z' },
  { href: '/import', label: 'Import', icon: 'M12 4v11M7 10l5 5 5-5M5 20h14' },
  { href: '/spending', label: 'Spending', icon: 'M5 20V10M12 20V4M19 20v-7' },
  { href: '/budget', label: 'Budget', icon: 'M4 6h16v12H4zM4 10h16' },
  { href: '/pots', label: 'One-offs', icon: 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4' },
  { href: '/loans', label: 'Loans', icon: 'M4 18l6-6 4 4 6-8' },
  { href: '/subscriptions', label: 'Subscriptions', icon: 'M4 12a8 8 0 0114-5M20 12a8 8 0 01-14 5M18 3v4h-4M6 21v-4h4' },
  { href: '/insights', label: 'Insights', icon: 'M12 3a6 6 0 00-3 11v3h6v-3a6 6 0 00-3-11zM10 21h4' },
  { href: '/query', label: 'Query', icon: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4' },
] as const;

export const SETTINGS_ITEM = {
  href: '/settings', label: 'Settings',
  icon: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.9l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.9.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.9.3h0a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.9-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.9v0a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
} as const;

export const CATEGORIES_ITEM = {
  href: '/categories', label: 'Categories',
  icon: 'M4 4h7l9 9-7 7-9-9zM8 8h.01',
} as const;

/** Small items under the main nav (not in the mock-up's 9 screens). */
export const SECONDARY_ITEMS = [CATEGORIES_ITEM, SETTINGS_ITEM] as const;
