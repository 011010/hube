/**
 * ARIA ids shared by the dropdown and the suggestion extension. Only one
 * suggestion dropdown can be active at a time, so fixed ids are enough.
 */
export const NOTE_LINK_LISTBOX_ID = 'note-link-suggest'

export function noteLinkOptionId(index: number): string {
  return `note-link-option-${index}`
}
