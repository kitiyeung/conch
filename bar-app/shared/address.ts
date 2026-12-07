// Addresses typed into settings: people often leave out the scheme, as in `192.168.1.20:18795`.

/** The address with `http://` in front when it names no scheme, and without trailing slashes. */
export function withScheme(address: string): string {
  return (/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `http://${address}`).replace(/\/+$/, "");
}

/**
 * An http(s) base URL for a typed address (scheme added when missing), or null when it can't be one. A plain pattern
 * instead of `new URL`, which the Bar's runtime may not have: a host name, IPv4 or [IPv6] host, an optional port and
 * an optional path, with no spaces, query or fragment.
 */
export function baseUrl(address: string): string | null {
  const url = withScheme(address.trim());
  return /^https?:\/\/([a-z0-9-]+(\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(:\d{1,5})?(\/[^\s?#]*)?$/i.test(url) ? url : null;
}
