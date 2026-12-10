import { useState, type ReactNode, type RefObject } from "react";
import { desktop } from "./desktop";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { NativeWindowPortal } from "./NativeWindowPortal";

export function WindowDialog({
  windowName,
  windowTitle,
  themeId,
  focusToken,
  title,
  message,
  icon,
  error,
  content,
  children,
  initialFocus,
  onCancel,
}: Readonly<{
  windowName: string;
  windowTitle: string;
  themeId: string;
  focusToken?: number;
  title: string;
  message: string;
  icon: Parameters<typeof Icon>[0]["icon"];
  error?: string;
  content: ReactNode;
  children: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  onCancel: () => void;
}>) {
  const [fallbackToModal, setFallbackToModal] = useState(false);
  const useNativeWindow = desktop.isNative && !fallbackToModal;

  if (useNativeWindow) {
    return (
      <NativeWindowPortal
        windowName={windowName}
        title={windowTitle}
        themeId={themeId}
        focusToken={focusToken}
        initialFocus={initialFocus}
        onClose={onCancel}
        onUnavailable={() => setFallbackToModal(true)}
      >
        <div className="app-window-shell" role="dialog" aria-label={title}>
          <header className="app-window-header">
            <div className="markora-dialog-icon"><Icon icon={icon} size={19} /></div>
            <div className="markora-dialog-copy">
              <h1>{title}</h1>
              <p>{message}</p>
              {error && <p role="alert">{error}</p>}
            </div>
          </header>
          <div className="app-window-body">{content}</div>
          <footer className="app-window-footer">{children}</footer>
        </div>
      </NativeWindowPortal>
    );
  }

  return (
    <Dialog
      title={title}
      message={message}
      variant="editor"
      icon={icon}
      error={error}
      initialFocus={initialFocus}
      onCancel={onCancel}
      content={content}
    >
      {children}
    </Dialog>
  );
}
