/** Keep the time separate so only the category can be ellipsized in a transaction row. */
export function rowMetaParts(category: string, when: string, metadata?: string, reserved = false) {
  if (metadata === undefined) return { category: reserved ? '' : category, time: when };
  if (metadata === when) return { category: '', time: when };
  const suffix = ` · ${when}`;
  if (when && metadata.endsWith(suffix)) return { category: metadata.slice(0, -suffix.length), time: when };
  return { category: metadata, time: '' };
}

/** Category uses any remaining first-line width; tags move only when time and tags cannot fit. */
export function rowTagsWrap(available: number, timeWidth: number, tagWidths: readonly number[], hasCategory: boolean): boolean {
  if (available <= 0 || tagWidths.length === 0) return false;
  const gaps = 6 * tagWidths.length; // time-to-first-tag, then each tag-to-tag
  const categoryMinimum = hasCategory ? 12 : 0; // room for at least the category ellipsis
  return timeWidth + tagWidths.reduce((sum, width) => sum + width, 0) + gaps + categoryMinimum > available;
}
