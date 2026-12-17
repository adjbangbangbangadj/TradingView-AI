import type { UIMessage } from 'ai';
import { isChartToolName, TOOL_SCHEMAS } from './tools';
import type { ChartController, ToolReceipt } from '../chart/controller';
import { executeLocalBacktest, runAndMountCustomIndicator } from '../sandbox/runner';

/** Max model→tool→model round trips the browser will auto-continue within one user turn. */
export const MAX_TOOL_STEPS = 5;

/** Number of LLM steps (request round trips) inside the latest assistant message. */
export function countAssistantSteps(messages: readonly UIMessage[]): number {
  const last = messages.at(-1);
  if (!last || last.role !== 'assistant') return 0;
  const steps = last.parts.filter((p) => p.type === 'step-start').length;
  return Math.max(steps, 1);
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
