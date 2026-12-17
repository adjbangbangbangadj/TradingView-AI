import type { McpServerConfig } from './types';

const MIN_SECRET_LEN = 4;

/**
 * Extract all potentially sensitive values (header values, Bearer tokens, env values,
 * URL userinfo & query param values) from MCP server configs so errors never leak secrets.
 */
export function collectMcpSecrets(
  configs: readonly Pick<McpServerConfig, 'url' | 'headers' | 'env'>[],
): string[] {
  const secrets = new Set<string>();
  const add = (val: string | undefined) => {
    const trimmed = val?.trim();
    if (trimmed && trimmed.length >= MIN_SECRET_LEN) {
      secrets.add(trimmed);
    }
  };

  for (const cfg of configs) {
    if (cfg.headers) {
      for (const v of Object.values(cfg.headers)) {
        add(v);
        const bearer = /^Bearer\s+(.+)$/i.exec(v.trim());
        if (bearer?.[1]) add(bearer[1]);
      }
    }
    if (cfg.env) {
      for (const v of Object.values(cfg.env)) {
        add(v);
      }
    }
    if (cfg.url) {
      try {
        const u = new URL(cfg.url);
        add(u.password);
        add(u.username);
        u.searchParams.forEach((v) => add(v));
      } catch {
        // Ignore malformed URL during secret extraction
      }
    }
  }

  // Sort longest first so full header values are replaced before shorter substrings
  return [...secrets].sort((a, b) => b.length - a.length);
}

/**
 * Scrub all known secrets, Bearer tokens, and sensitive query parameters from text.
 */
export function redactMcpSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= MIN_SECRET_LEN) {
      out = out.split(secret).join('***');
      const encoded = encodeURIComponent(secret);
      if (encoded.length >= MIN_SECRET_LEN && encoded !== secret) {
        out = out.split(encoded).join('***');
      }
    }
  }
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***');
  out = out.replace(
    /([?&](?:token|api_?key|key|secret|access_token|auth|password)=)[^&\s"']+/gi,
    '$1***',
  );
  return out;
}

export function describeMcpError(
  err: unknown,
  configs: readonly Pick<McpServerConfig, 'url' | 'headers' | 'env'>[] = [],
  extraSecrets: readonly (string | undefined)[] = [],
): string {
  const e = err as { message?: string; code?: string | number; cause?: { message?: string } };
  const parts: string[] = [e?.message ?? String(err)];
  if (e?.code !== undefined && !parts[0]?.includes(String(e.code))) {
    parts.push(`code=${String(e.code)}`);
  }
  if (e?.cause?.message && e.cause.message !== e?.message) {
    parts.push(e.cause.message);
  }
  const secrets = [
    ...collectMcpSecrets(configs),
    ...extraSecrets.filter((s): s is string => typeof s === 'string' && s.trim().length >= MIN_SECRET_LEN),
  ];
  return redactMcpSecrets(parts.join(' | '), secrets);
}
