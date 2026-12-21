/**
 * Checks whether a keyboard event originated inside an editable input,
 * including inputs nested inside Shadow DOM (e.g. Agentation overlay).
 */
export function isEditableEventTarget(e: KeyboardEvent): boolean {
  const path =
    typeof e.composedPath === 'function' ? e.composedPath() : [e.target]
  for (const node of path) {
    if (!node || !(node instanceof HTMLElement)) continue
    const tag = node.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
    if (node.isContentEditable) return true
    if (
      node.hasAttribute('data-feedback-toolbar') ||
      node.hasAttribute('data-annotation-popup') ||
      node.id?.toLowerCase().includes('agentation')
    ) {
      return true
    }
  }

  const active = document.activeElement
  if (active instanceof HTMLElement) {
    if (
      active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT' ||
      active.isContentEditable
    ) {
      return true
    }
    const shadowActive = active.shadowRoot?.activeElement
    if (
      shadowActive instanceof HTMLElement &&
      (shadowActive.tagName === 'INPUT' ||
        shadowActive.tagName === 'TEXTAREA' ||
        shadowActive.tagName === 'SELECT' ||
        shadowActive.isContentEditable)
    ) {
      return true
    }
  }

  return false
}
