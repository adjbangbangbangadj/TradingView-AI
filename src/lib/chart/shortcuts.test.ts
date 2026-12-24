import { describe, expect, it } from 'vitest';
import { isEditableEventTarget, resolveShortcutAction } from './shortcuts';

function fakeEl(tagName: string, opts?: { contentEditable?: boolean; modal?: boolean }) {
  return {
    tagName,
    isContentEditable: Boolean(opts?.contentEditable),
    closest: (sel: string) => (opts?.modal && sel.includes('dialog') ? {} : null),
  } as unknown as EventTarget;
}

describe('shortcuts & editable-target safety guard', () => {
  it('blocks shortcuts inside inputs, textareas, selects, contentEditable, dialogs, and IME composition', () => {
    expect(isEditableEventTarget(fakeEl('INPUT'))).toBe(true);
    expect(isEditableEventTarget(fakeEl('TEXTAREA'))).toBe(true);
    expect(isEditableEventTarget(fakeEl('SELECT'))).toBe(true);
    expect(isEditableEventTarget(fakeEl('DIV', { contentEditable: true }))).toBe(true);
    expect(isEditableEventTarget(fakeEl('DIV', { modal: true }))).toBe(true);
    expect(isEditableEventTarget(fakeEl('CANVAS'))).toBe(false);

    expect(
      resolveShortcutAction({ key: 'z', ctrlKey: true, target: fakeEl('TEXTAREA') }),
    ).toBeNull();
    expect(
      resolveShortcutAction({ key: 'Delete', target: fakeEl('DIV', { modal: true }) }),
    ).toBeNull();
    expect(
      resolveShortcutAction({ key: 'h', altKey: true, isComposing: true, target: fakeEl('CANVAS') }),
    ).toBeNull();
  });

  it('maps Phase 3B shortcuts accurately', () => {
    const canvas = fakeEl('CANVAS');
    expect(resolveShortcutAction({ key: 'z', ctrlKey: true, target: canvas })).toEqual({ type: 'undo' });
    expect(resolveShortcutAction({ key: 'z', metaKey: true, target: canvas })).toEqual({ type: 'undo' });
    expect(resolveShortcutAction({ key: 'y', ctrlKey: true, target: canvas })).toEqual({ type: 'redo' });
    expect(resolveShortcutAction({ key: 'Z', ctrlKey: true, shiftKey: true, target: canvas })).toEqual({ type: 'redo' });
    expect(resolveShortcutAction({ key: 'd', ctrlKey: true, target: canvas })).toEqual({ type: 'clone' });

    expect(resolveShortcutAction({ key: 'h', code: 'KeyH', altKey: true, target: canvas })).toEqual({ type: 'tool', tool: 'hray' });
    expect(resolveShortcutAction({ key: 't', code: 'KeyT', altKey: true, target: canvas })).toEqual({ type: 'tool', tool: 'segment' });
    expect(resolveShortcutAction({ key: 'f', code: 'KeyF', altKey: true, target: canvas })).toEqual({ type: 'tool', tool: 'fib' });
    expect(resolveShortcutAction({ key: 'v', code: 'KeyV', altKey: true, target: canvas })).toEqual({ type: 'tool', tool: 'avwap' });

    expect(resolveShortcutAction({ key: 'Delete', target: canvas })).toEqual({ type: 'delete' });
    expect(resolveShortcutAction({ key: 'Backspace', target: canvas })).toEqual({ type: 'delete' });
    expect(resolveShortcutAction({ key: 'Enter', target: canvas })).toEqual({ type: 'finish' });
    expect(resolveShortcutAction({ key: 'Escape', target: canvas })).toEqual({ type: 'cancel' });
  });
});
