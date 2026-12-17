import { z } from 'zod';

export const providerConfigSchema = z.object({
  baseUrl: z
    .string()
    .url()
    .refine((u) => /^https?:\/\//i.test(u), 'baseUrl must be http(s)'),
  apiKey: z.string().max(500).optional(),
  modelId: z.string().min(1).max(200),
  temperature: z.number().min(0).max(2).default(0.3),
});

export type ProviderConfigInput = z.infer<typeof providerConfigSchema>;

/** Remove any occurrence of the secret from a string (error messages may echo headers). */
export function redactSecret(text: string, secret: string | undefined): string {
  let out = text;
  if (secret && secret.length >= 4) out = out.split(secret).join('***');
  return out.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1***');
}

export function describeError(e: unknown, secret?: string): string {
  const err = e as { message?: string; statusCode?: number; responseBody?: string; cause?: { message?: string } };
  const parts = [err?.message ?? String(e)];
  if (err?.statusCode) parts.push(`HTTP ${err.statusCode}`);
  if (err?.responseBody) parts.push(String(err.responseBody).slice(0, 300));
  if (err?.cause?.message && err.cause.message !== err.message) parts.push(err.cause.message);
  return redactSecret(parts.join(' | '), secret);
}
