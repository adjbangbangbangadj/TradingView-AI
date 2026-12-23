import type { UIMessage } from 'ai';
import { isChartToolName, TOOL_SCHEMAS } from './tools';
import type { ChartController, ToolReceipt } from '../chart/controller';
import { executeLocalBacktest, runAndMountCustomIndicator } from '../sandbox/runner';

/** Base max model→tool→model round trips when only built-in chart/sandbox tools are active. */
export const BASE_MAX_TOOL_STEPS = 5;
export const MAX_TOOL_STEPS = BASE_MAX_TOOL_STEPS;

/** Elevated step cap when external MCP tools are active (hybrid MCP + chart tool chains). */
export const MCP_MAX_TOOL_STEPS = 8;

export function resolveMaxToolSteps(activeMcpToolCount: number): number {
  return activeMcpToolCount > 0 ? MCP_MAX_TOOL_STEPS : BASE_MAX_TOOL_STEPS;
}

/** Number of LLM steps (request round trips) inside the latest assistant message. */
export function countAssistantSteps(messages: readonly UIMessage[]): number {
  const last = messages.at(-1);
  if (!last || last.role !== 'assistant') return 0;
  const steps = last.parts.filter((p) => p.type === 'step-start').length;
  return Math.max(steps, 1);
}

/**
 * Compute remaining server-side `isStepCount(...)` budget for the current HTTP request
 * so multi-request hybrid (server MCP + browser chart) turns never inflate beyond the total cap.
 */
export function computeRemainingStepBudget(
  messages: readonly UIMessage[],
  activeMcpToolCount: number,
): number {
  const cap = resolveMaxToolSteps(activeMcpToolCount);
  const last = messages.at(-1);
  const prior = last?.role === 'assistant' ? countAssistantSteps(messages) : 0;
  return Math.max(1, cap - prior);
}

/**
 * Whitelist guard for browser `useChat.onToolCall`:
 * returns true ONLY for built-in non-dynamic browser chart/sandbox tools, preventing the
 * browser from ever sending a bogus error receipt for server-executed `mcp__*` tools.
 */
export function shouldClientHandleToolCall(toolCall: {
  toolName: string;
  dynamic?: boolean;
}): boolean {
  if (toolCall.dynamic) return false;
  return isChartToolName(toolCall.toolName);
}

/**
 * Guard used in `sendAutomaticallyWhen`: only resubmit if the last assistant message has
 * all tool outputs AND we are still below the per-turn step cap (prevents draw loops).
 */
export function shouldAutoContinue(
  messages: readonly UIMessage[],
  isCompleteWithToolCalls: (m: { messages: UIMessage[] }) => boolean,
  maxSteps = MAX_TOOL_STEPS,
): boolean {
  if (!isCompleteWithToolCalls({ messages: messages as UIMessage[] })) return false;
  return countAssistantSteps(messages) < maxSteps;
}

/** Validate & dispatch a tool call against the live chart controller. Never throws. */
export async function executeChartTool(
  controller: ChartController | null,
  toolName: string,
  input: unknown,
): Promise<ToolReceipt> {
  if (!controller) return { ok: false, reason: 'Chart is not ready yet.' };
  if (!isChartToolName(toolName)) return { ok: false, reason: `Unknown tool ${toolName}` };
  const parsed = TOOL_SCHEMAS[toolName].safeParse(input ?? {});
  if (!parsed.success) {
    return { ok: false, reason: `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` };
  }
  try {
    switch (toolName) {
      case 'drawHorizontalLine':
        return controller.drawHorizontalLine(TOOL_SCHEMAS.drawHorizontalLine.parse(input));
      case 'drawPriceRange':
        return controller.drawPriceRange(TOOL_SCHEMAS.drawPriceRange.parse(input));
      case 'drawFibRetracement':
        return controller.drawFibRetracement(TOOL_SCHEMAS.drawFibRetracement.parse(input));
      case 'drawFibExtension':
        return controller.drawFibExtension(TOOL_SCHEMAS.drawFibExtension.parse(input));
      case 'drawFibChannel':
        return controller.drawFibChannel(TOOL_SCHEMAS.drawFibChannel.parse(input));
      case 'drawPositionPlan':
        return controller.drawPositionPlan(TOOL_SCHEMAS.drawPositionPlan.parse(input));
      case 'addIndicator':
        return controller.addIndicator(TOOL_SCHEMAS.addIndicator.parse(input));
      case 'switchTimeframe':
        return await controller.switchTimeframe(TOOL_SCHEMAS.switchTimeframe.parse(input));
      case 'clearAiDrawings':
        return controller.clearAiDrawings();
      case 'createCustomIndicator':
        return await runAndMountCustomIndicator(
          controller,
          TOOL_SCHEMAS.createCustomIndicator.parse(input),
        );
      case 'runBacktest':
        return await executeLocalBacktest(
          controller,
          TOOL_SCHEMAS.runBacktest.parse(input),
        );
    }
  } catch (e) {
    return { ok: false, reason: `Execution error: ${(e as Error).message}` };
  }
}
