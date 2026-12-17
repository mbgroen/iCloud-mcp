/** All tools, in the order they are registered. */

import { algemeenTools } from './algemeen.js';
import { agendaTools } from './agenda.js';
import { contactenTools } from './contacten.js';
import { mailTools } from './mail.js';
import type { ToolDefinition, ToolShape } from './types.js';

export const ALL_TOOLS: ToolDefinition<ToolShape>[] = [...algemeenTools, ...agendaTools, ...contactenTools, ...mailTools];
