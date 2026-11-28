export function isSafePostLoginRedirect(value: string, siteUrl: string): boolean {
  // Reject control characters before the URL parser can discard them.
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f-\x9f]/.test(value)) return false

  if (value.startsWith('/')) return !value.startsWith('//') && !value.startsWith('/\\')
  if (!/^https?:\/\//i.test(value)) return false
  try {
    return new URL(value).origin === new URL(siteUrl).origin
  } catch {
    return false
  }
}
