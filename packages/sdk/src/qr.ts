export interface ParsedVerifyParams {
  brand: string;
  batch: string;
  serial: string;
  secret?: string;
}

export function buildVerifyUrl(
  appBaseUrl: string,
  brand: string,
  batch: string,
  serial: string,
  secret?: string,
): string {
  const trimmedBase = appBaseUrl.replace(/\/+$/, "");
  const base = `${trimmedBase}/v/${encodeURIComponent(brand)}/${encodeURIComponent(batch)}/${encodeURIComponent(serial)}`;
  if (secret !== undefined && secret.length > 0) {
    return `${base}#s=${encodeURIComponent(secret)}`;
  }
  return base;
}

export function parseVerifyPath(pathname: string): ParsedVerifyParams | null {
  const hashIdx = pathname.indexOf("#");
  const beforeHash = hashIdx >= 0 ? pathname.slice(0, hashIdx) : pathname;
  const fragment = hashIdx >= 0 ? pathname.slice(hashIdx + 1) : "";

  const clean = beforeHash.split("?")[0] ?? "";
  const match = /^\/v\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(clean);
  if (!match?.[1] || !match[2] || !match[3]) {
    return null;
  }

  const result: ParsedVerifyParams = {
    brand: decodeURIComponent(match[1]),
    batch: decodeURIComponent(match[2]),
    serial: decodeURIComponent(match[3]),
  };

  if (fragment) {
    const params = new URLSearchParams(fragment);
    const secret = params.get("s");
    if (secret !== null && secret.length > 0) {
      result.secret = secret;
    }
  }

  return result;
}

export function parseVerifyUri(uriOrUrl: string): ParsedVerifyParams | null {
  const raw = uriOrUrl.trim();
  if (!raw) return null;

  if (raw.startsWith("veritag://")) {
    const withoutScheme = raw.slice("veritag://".length);
    const hashIdx = withoutScheme.indexOf("#");
    const beforeHash = hashIdx >= 0 ? withoutScheme.slice(0, hashIdx) : withoutScheme;
    const fragment = hashIdx >= 0 ? withoutScheme.slice(hashIdx) : "";
    const rest = beforeHash.split("?")[0] ?? "";
    const normalizedPath = rest.startsWith("v/") ? `/${rest}` : `/v/${rest}`;
    return parseVerifyPath(`${normalizedPath}${fragment}`);
  }

  if (raw.startsWith("https://") || raw.startsWith("http://")) {
    try {
      const parsed = new URL(raw);
      return parseVerifyPath(`${parsed.pathname}${parsed.hash}`);
    } catch {
      return null;
    }
  }

  return parseVerifyPath(raw);
}
