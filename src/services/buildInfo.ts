/**
 * Which build of Velnora this is, for the line under Sign out.
 * The release workflow passes the Git tag (e.g. v1.3.9) and the commit; Expo inlines EXPO_PUBLIC_* into the bundle at build time.
 */

/** "Version v1.3.9" for a tagged release, "Build 9233111" for a build from a branch, "Development build" otherwise. */
export function buildLabel(tag?: string | null, commit?: string | null): string {
  const t = (tag ?? '').trim();
  if (t) return `Version ${/^\d/.test(t) ? `v${t}` : t}`;
  const c = (commit ?? '').trim();
  if (/^[0-9a-f]{7,40}$/i.test(c)) return `Build ${c.slice(0, 7)}`;
  return 'Development build';
}

// Written out in full (process.env.EXPO_PUBLIC_…): only that form is inlined into the bundle.
export const APP_BUILD_LABEL = typeof process !== 'undefined'
  ? buildLabel(process.env.EXPO_PUBLIC_APP_TAG, process.env.EXPO_PUBLIC_APP_COMMIT)
  : buildLabel(null, null);
