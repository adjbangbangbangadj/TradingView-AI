import { z } from 'zod';

export const MCP_SERVER_ID_RE = /^[a-z][a-z0-9]{1,11}$/;

const stringRecordSchema = z
  .record(z.string().min(1).max(120), z.string().max(2000))
  .refine((obj) => Object.keys(obj).length <= 20, 'Too many key-value entries (max 20)');

export const mcpServerConfigSchema = z
  .object({
    id: z
      .string()
      .regex(
        MCP_SERVER_ID_RE,
        'serverId must be 2–12 lowercase alphanumeric chars starting with a letter',
      ),
    name: z.string().min(1).max(60),
    enabled: z.boolean().default(true),
    transport: z.enum(['streamable_http', 'sse', 'stdio']),
    url: z.string().max(1000).optional(),
    headers: stringRecordSchema.optional(),
    command: z.string().max(300).optional(),
    args: z.array(z.string().max(500)).max(24).optional(),
    env: stringRecordSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.transport === 'stdio') {
      if (!val.command || !val.command.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['command'],
          message: 'Stdio MCP server requires a non-empty command',
        });
      }
    } else if (!val.url || !val.url.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['url'],
        message: 'Remote MCP server requires a URL',
      });
    }
  });

export const mcpToolDefSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  inputSchema: z
    .record(z.string(), z.unknown())
    .refine((s) => JSON.stringify(s).length <= 16_384, 'Tool inputSchema exceeds 16KB limit'),
  enabled: z.boolean().default(true),
});

export const mcpServerBundleSchema = z.object({
  config: mcpServerConfigSchema,
  tools: z.array(mcpToolDefSchema).max(64),
});

export const mcpServersPayloadSchema = z
  .array(mcpServerBundleSchema)
  .max(12)
  .default([])
  .refine(
    (bundles) => bundles.reduce((sum, b) => sum + b.tools.length, 0) <= 100,
    'Total MCP tools across servers cannot exceed 100',
  );

export const mcpTestRequestSchema = z.object({
  server: mcpServerConfigSchema,
  blockPrivateHosts: z.boolean().optional(),
});
