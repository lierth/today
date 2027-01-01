const formatterCache = new Map<string, Intl.DateTimeFormat>();

/**
 * Formats a Date using a cached Intl.DateTimeFormat instance to avoid
 * repeatedly constructing formatters during renders.
 */
export function formatIntlDate(
  locale: string,
  options: Intl.DateTimeFormatOptions,
  date: Date,
): string {
  const keys = Object.keys(options).sort() as Array<keyof Intl.DateTimeFormatOptions>;
  const sig = keys.map((k) => `${k}=${String(options[k])}`).join('&');
  const cacheKey = `${locale}|${sig}`;
  let fmt = formatterCache.get(cacheKey);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, options);
    formatterCache.set(cacheKey, fmt);
  }
  return fmt.format(date);
}
