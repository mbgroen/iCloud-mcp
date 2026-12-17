/**
 * The shape of a tool definition and the access model around it.
 *
 * Every tool declares its service and the access level it needs. The server
 * registers only the tools the user has enabled, and re-checks the rights when
 * a tool is actually called: registration filtering alone would be a single
 * point of failure.
 */

import type { z } from 'zod';
import type { AccessLevel, Service } from '../config.js';
import type { Context } from '../context.js';

export type ToolShape = z.ZodRawShape;

export interface ToolDefinition<S extends ToolShape = ToolShape> {
  /** Tool name as exposed over MCP. Dutch, snake_case. */
  name: string;
  title: string;
  /** Description the model reads: what it does and when to use it. */
  description: string;
  /** `algemeen` tools are always available. */
  service: Service | 'algemeen';
  access: AccessLevel;
  /** The tool sends mail. Needs "Mail verzenden" on top of `access`. */
  sends?: boolean;
  /**
   * The tool can also save a draft instead of sending (`als_concept`). It is
   * then visible with "Mail verzenden" or with writing allowed; `requirement`
   * decides per call.
   */
  draftAlternative?: boolean;
  /** The effect cannot be undone. */
  destructive?: boolean;
  idempotent?: boolean;
  inputSchema: S;
  /**
   * Optional per-call extra requirement, e.g. a reply that is saved as a draft
   * instead of sent needs `schrijven` instead of "Mail verzenden".
   */
  requirement?: (args: z.infer<z.ZodObject<S>>) => { access: AccessLevel; sends: boolean } | undefined;
  /** Short summary for the confirmation question before an effect. */
  summarize?: (args: z.infer<z.ZodObject<S>>) => string;
  handler: (ctx: Context, args: z.infer<z.ZodObject<S>>) => Promise<unknown>;
}

export function defineTool<S extends ToolShape>(definition: ToolDefinition<S>): ToolDefinition<ToolShape> {
  return definition as unknown as ToolDefinition<ToolShape>;
}
