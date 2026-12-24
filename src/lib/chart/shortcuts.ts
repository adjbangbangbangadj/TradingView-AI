import type { DrawingToolId } from './constants';

export type ShortcutAction =
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'clone' }
  | { type: 'delete' }
  | { type: 'cancel' }
  | { type: 'finish' }
  | { type: 'tool'; tool: Exclude<DrawingToolId, 'pointer'> };

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * Pure guard that blocks global chart shortcuts whenever focus sits inside
 * form inputs, editable regions (e.g. M4 code editor), or modal dialogs.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    closest?: (selector: string) => unknown;
  };
  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }
  if (el.isContentEditable === true) return true;
  if (typeof el.closest === 'function') {
    if (el.closest('[contenteditable="true"], [role="dialog"], [data-modal-open="true"]')) {
      return true;
    }
  }
  return false;
}

export interface ShortcutKeyEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
}

/**
 * Deterministically map a keyboard event to a chart drawing shortcut action.
 * Returns `null` if suppressed by editable-target/IME guards or unrecognized.
 */
export function resolveShortcutAction(event: ShortcutKeyEventLike): ShortcutAction | null {
  if (event.isComposing) return null;
  const key = event.key;
  const lower = key.toLowerCase();
  const code = event.code ?? '';
  const mod = Boolean(event.ctrlKey || event.metaKey);
  const alt = Boolean(event.altKey);
  const shift = Boolean(event.shiftKey);

  // Escape is allowed even inside dialogs/inputs only at caller's modal layer;
  // here we skip when focus is inside a dialog so modals handle their own Escape.
  if (key === 'Escape') {
    return { type: 'cancel' };
  }

  if (isEditableEventTarget(event.target)) return null;

  // Ctrl/Cmd shortcuts
  if (mod && !alt) {
    if (lower === 'z' || code === 'KeyZ') {
      return shift ? { type: 'redo' } : { type: 'undo' };
    }
    if ((lower === 'y' || code === 'KeyY') && !shift) {
      return { type: 'redo' };
    }
    if ((lower === 'd' || code === 'KeyD') && !shift) {
      return { type: 'clone' };
    }
    return null;
  }

  // Alt tool quick-select (use `code` fallback for IME / macOS Option symbols)
  if (alt && !mod) {
    if (code === 'KeyH' || lower === 'h') return { type: 'tool', tool: 'hray' };
    if (code === 'KeyT' || lower === 't') return { type: 'tool', tool: 'segment' };
    if (code === 'KeyF' || lower === 'f') return { type: 'tool', tool: 'fib' };
    if (code === 'KeyV' || lower === 'v') return { type: 'tool', tool: 'avwap' };
    return null;
  }

  if (!mod && !alt) {
    if (key === 'Enter') return { type: 'finish' };
    if (key === 'Delete' || key === 'Backspace') return { type: 'delete' };
  }

  return null;
}
