import type { EditorView } from "prosemirror-view";

export function findScrollContainer(element: HTMLElement): HTMLElement | null {
  const win = element.ownerDocument.defaultView;
  if (!win) return null;
  let current = element.parentElement;
  while (current && current !== element.ownerDocument.body && current !== element.ownerDocument.documentElement) {
    const overflowY = win.getComputedStyle(current).overflowY;
    if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

export function getBlockElements(view: EditorView): HTMLElement[] | HTMLCollection {
  const children = view.dom.children;
  if (children.length === view.state.doc.childCount) {
    return children;
  }
  const elements: HTMLElement[] = [];
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i] as HTMLElement;
    if (child.classList.contains("ProseMirror-gapcursor") || child.classList.contains("ProseMirror-widget")) {
      continue;
    }
    elements.push(child);
  }
  return elements;
}

export function findFirstBlockBelowY(elements: HTMLElement[] | HTMLCollection, targetY: number): number {
  let low = 0;
  let high = elements.length - 1;
  let result = elements.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const rect = (elements[mid] as HTMLElement).getBoundingClientRect();
    if (rect.bottom >= targetY) {
      result = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return result;
}

export function findLastBlockAboveY(elements: HTMLElement[] | HTMLCollection, targetY: number): number {
  let low = 0;
  let high = elements.length - 1;
  let result = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const rect = (elements[mid] as HTMLElement).getBoundingClientRect();
    if (rect.top <= targetY) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}
