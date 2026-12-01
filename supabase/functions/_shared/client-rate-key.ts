// Rate-limit key for a client address.
//
// An IPv6 customer normally holds a whole /64 (2^64 addresses), so a counter on the full address
// lets one caller use the whole project budget. The key is therefore the /64 prefix for IPv6 and
// the full address for IPv4, including an IPv4 address written in IPv4-mapped IPv6 form.

const MAX_CLIENT_ADDRESS_CHARS = 45;

const parseIpv4Octets = (value: string): number[] | null => {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    // A leading zero is ambiguous (some parsers read it as octal), so it is not accepted.
    if (!/^(?:0|[1-9][0-9]{0,2})$/u.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    octets.push(octet);
  }
  return octets;
};

const parseIpv6Groups = (segment: string, allowIpv4Tail: boolean): number[] | null => {
  if (segment === '') return [];
  const parts = segment.split(':');
  const groups: number[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part.includes('.')) {
      if (!allowIpv4Tail || index !== parts.length - 1) return null;
      const octets = parseIpv4Octets(part);
      if (!octets) return null;
      groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      continue;
    }
    if (!/^[0-9a-f]{1,4}$/iu.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
};

// Returns the eight 16-bit groups of an IPv6 address, with `::` expanded, or null.
const parseIpv6 = (value: string): number[] | null => {
  if (!value.includes(':') || !/^[0-9a-f:.]+$/iu.test(value)) return null;
  const halves = value.split('::');
  if (halves.length > 2) return null;
  if (halves.length === 1) {
    const groups = parseIpv6Groups(halves[0], true);
    return groups && groups.length === 8 ? groups : null;
  }
  const head = parseIpv6Groups(halves[0], false);
  const tail = parseIpv6Groups(halves[1], true);
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  // `::` stands for one or more zero groups.
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
};

/**
 * Returns the rate-limit key for a client address, or null when the value is not an IP address.
 * - IPv4 `203.0.113.10` gives `203.0.113.10`.
 * - IPv4-mapped IPv6 `::ffff:203.0.113.10` gives `203.0.113.10`.
 * - Other IPv6 gives its /64 prefix, for example `2001:db8:85a3:0::/64`.
 */
export const getClientRateLimitKey = (address: string): string | null => {
  if (!address || address.length > MAX_CLIENT_ADDRESS_CHARS) return null;
  if (!address.includes(':')) {
    const octets = parseIpv4Octets(address);
    return octets ? octets.join('.') : null;
  }
  const groups = parseIpv6(address);
  if (!groups) return null;
  const isIpv4Mapped =
    groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 &&
    groups[4] === 0 && groups[5] === 0xffff;
  if (isIpv4Mapped) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.');
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
};
