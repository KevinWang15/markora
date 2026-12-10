import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

function syncRootAttributes(source: HTMLElement, target: HTMLElement) {
  const synced = ["data-mdw-theme", "data-mdw-theme-id", "data-user-theme", "class", "lang", "dir"] as const;
  for (const attr of synced) {
    const value = source.getAttribute(attr);
    if (value === null) target.removeAttribute(attr);
    else target.setAttribute(attr, value);
  }
  const colorScheme = source.style.colorScheme;
  if (colorScheme) target.style.colorScheme = colorScheme;
  else target.style.removeProperty("color-scheme");
}

function syncUserThemeStyle(sourceDoc: Document, targetDoc: Document) {
  const sourceStyle = sourceDoc.getElementById("markora-user-theme");
  const existing = targetDoc.getElementById("markora-user-theme");
  const css = sourceStyle?.textContent ?? "";
  if (!css) {
    existing?.remove();
    return;
  }
  if (existing) {
    if (existing.textContent !== css) existing.textContent = css;
    return;
  }
  const style = targetDoc.createElement("style");
  style.id = "markora-user-theme";
  style.textContent = css;
  targetDoc.head.append(style);
}

function copyStylesheets(sourceDoc: Document, targetDoc: Document) {
  for (const node of Array.from(sourceDoc.head.querySelectorAll('link[rel="stylesheet"], style'))) {
    if (node instanceof HTMLLinkElement && node.href) {
      const link = targetDoc.createElement("link");
      link.rel = "stylesheet";
      link.href = node.href;
      targetDoc.head.append(link);
    } else if (node instanceof HTMLStyleElement) {
      const style = targetDoc.createElement("style");
      if (node.id) style.id = node.id;
      style.textContent = node.textContent;
      targetDoc.head.append(style);
    }
  }
  if ("adoptedStyleSheets" in sourceDoc && Array.isArray(sourceDoc.adoptedStyleSheets)) {
    for (const sheet of sourceDoc.adoptedStyleSheets) {
      try {
        const cssText = Array.from(sheet.cssRules).map(rule => rule.cssText).join("\n");
        if (cssText) {
          const style = targetDoc.createElement("style");
          style.textContent = cssText;
          targetDoc.head.append(style);
        }
      } catch {
        // Ignore cross-origin sheets if any exist.
      }
    }
  }
}

export function NativeWindowPortal({
  windowName,
  title,
  themeId,
  focusToken = 0,
  initialFocus,
  onClose,
  onUnavailable,
  children,
}: Readonly<{
  windowName: string;
  title: string;
  themeId: string;
  focusToken?: number;
  initialFocus?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onUnavailable?: () => void;
  children: ReactNode;
}>) {
  const [mountNode, setMountNode] = useState<HTMLDivElement | null>(null);
  const childWinRef = useRef<Window | null>(null);
  const onCloseRef = useRef(onClose);
  const onUnavailableRef = useRef(onUnavailable);
  onCloseRef.current = onClose;
  onUnavailableRef.current = onUnavailable;

  useEffect(() => {
    const childWin = window.open("about:blank", windowName);
    if (!childWin) {
      onUnavailableRef.current?.();
      return;
    }
    childWinRef.current = childWin;

    const childDoc = childWin.document;
    childDoc.head.textContent = "";
    childDoc.body.textContent = "";
    const meta = childDoc.createElement("meta");
    meta.setAttribute("charset", "utf-8");
    childDoc.head.append(meta);
    childDoc.title = title;

    copyStylesheets(document, childDoc);
    syncRootAttributes(document.documentElement, childDoc.documentElement);

    const container = childDoc.createElement("div");
    container.className = "markora-app mdw-ui app-child-window";
    container.setAttribute("data-theme", themeId);
    childDoc.body.append(container);
    setMountNode(container);

    const observer = new MutationObserver(() => {
      if (!childWin.closed) {
        syncRootAttributes(document.documentElement, childDoc.documentElement);
        syncUserThemeStyle(document, childDoc);
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-mdw-theme", "data-mdw-theme-id", "data-user-theme", "class", "style", "lang", "dir"],
    });
    const headObserver = new MutationObserver(() => {
      if (!childWin.closed) syncUserThemeStyle(document, childDoc);
    });
    headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });

    let closingFromParent = false;
    const handleUnload = () => {
      if (!closingFromParent) onCloseRef.current();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    childWin.addEventListener("beforeunload", handleUnload);
    childWin.addEventListener("keydown", handleKeyDown);
    childWin.focus();

    return () => {
      closingFromParent = true;
      observer.disconnect();
      headObserver.disconnect();
      childWin.removeEventListener("beforeunload", handleUnload);
      childWin.removeEventListener("keydown", handleKeyDown);
      setMountNode(null);
      childWinRef.current = null;
      if (!childWin.closed) childWin.close();
    };
  }, [windowName]);

  useEffect(() => {
    const childWin = childWinRef.current;
    if (childWin && !childWin.closed) childWin.document.title = title;
  }, [title]);

  useEffect(() => {
    mountNode?.setAttribute("data-theme", themeId);
  }, [mountNode, themeId]);

  useEffect(() => {
    if (mountNode && initialFocus?.current) {
      initialFocus.current.focus();
    }
  }, [mountNode, initialFocus]);

  useEffect(() => {
    if (focusToken > 0) {
      const childWin = childWinRef.current;
      if (childWin && !childWin.closed) childWin.focus();
    }
  }, [focusToken]);

  return mountNode ? createPortal(children, mountNode) : null;
}
