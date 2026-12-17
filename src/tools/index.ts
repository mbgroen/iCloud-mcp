import { calendarTools } from './calendar.js';
import { contactTools } from './contacts.js';
import { generalTools } from './general.js';
import { mailTools } from './mail.js';
import type { ToolDefinition, ToolShape } from './types.js';

export const ALL_TOOLS: ToolDefinition<ToolShape>[] = [...generalTools, ...calendarTools, ...contactTools, ...mailTools];
