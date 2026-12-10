import ChevronDown from "@lucide/icons/icons/chevron-down";
import ChevronRight from "@lucide/icons/icons/chevron-right";
import FilePlus2 from "@lucide/icons/icons/file-plus";
import FileText from "@lucide/icons/icons/file-text";
import Folder from "@lucide/icons/icons/folder";
import FolderOpen from "@lucide/icons/icons/folder-open";
import RefreshCw from "@lucide/icons/icons/refresh-cw";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Icon } from "./Icon";
import type { WorkspaceNode, WorkspaceTree } from "./workspace";

export function WorkspaceTreeView({
  tree,
  currentPath,
  currentFolderHint,
  isNative,
  onOpenFile,
  onOpenFolder,
  onOpenFolderPath,
  onRefresh,
  onCreateFile,
}: Readonly<{
  tree: WorkspaceTree | null;
  currentPath: string | null;
  currentFolderHint: Readonly<{ name: string; path: string }> | null;
  isNative: boolean;
  onOpenFile: (path: string) => void;
  onOpenFolder: () => void;
  onOpenFolderPath: (path: string) => void;
  onRefresh: () => void;
  onCreateFile: (name: string) => Promise<boolean>;
}>) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const newInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCollapsed(new Set());
    setCreating(false);
    setNewFileName("");
  }, [tree?.rootPath]);

  useEffect(() => {
    if (creating) newInputRef.current?.focus();
  }, [creating]);

  if (!tree) {
    return <div className="app-workspace-empty">
      <div className="app-sidebar-empty">
        <span className="app-sidebar-empty-icon"><Icon icon={FolderOpen} size={20} /></span>
        <strong>No folder open</strong>
        <span>Open a folder to browse Markdown files and jump between them with quick open.</span>
        <div className="app-workspace-empty-actions">
          <button className="markora-dialog-button markora-dialog-button-primary" onClick={onOpenFolder} type="button">
            Open folder…
          </button>
          {isNative && currentFolderHint && (
            <button
              className="markora-dialog-button"
              onClick={() => onOpenFolderPath(currentFolderHint.path)}
              title={currentFolderHint.path}
              type="button"
            >
              Open “{currentFolderHint.name}”
            </button>
          )}
        </div>
      </div>
    </div>;
  }

  const toggleFolder = (folderPath: string) => {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const renderNodes = (nodes: readonly WorkspaceNode[], depth: number) => nodes.map(node => {
    if (node.kind === "folder") {
      const isOpen = !collapsed.has(node.path);
      return <div className="app-tree-branch" key={node.path}>
        <button
          aria-expanded={isOpen}
          className="app-tree-item app-tree-folder"
          onClick={() => toggleFolder(node.path)}
          style={{ "--tree-depth": Math.min(depth, 5) } as CSSProperties}
          title={node.relativePath}
          type="button"
        >
          <Icon icon={isOpen ? ChevronDown : ChevronRight} size={14} />
          <Icon icon={isOpen ? FolderOpen : Folder} size={15} />
          <span className="app-tree-label">{node.name}</span>
        </button>
        {isOpen && renderNodes(node.children, depth + 1)}
      </div>;
    }
    return <button
      className="app-tree-item app-tree-file"
      data-current={node.path === currentPath || undefined}
      key={node.path}
      onClick={() => onOpenFile(node.path)}
      style={{ "--tree-depth": Math.min(depth, 5) } as CSSProperties}
      title={node.relativePath}
      type="button"
    >
      <Icon icon={FileText} size={15} />
      <span className="app-tree-label">{node.name}</span>
    </button>;
  });

  const submitNewFile = async () => {
    const trimmed = newFileName.trim();
    if (!trimmed) { setCreating(false); return; }
    if (await onCreateFile(trimmed)) {
      setCreating(false);
      setNewFileName("");
    }
  };

  return <div className="app-files">
    <div className="app-files-header">
      <span className="app-files-root" title={tree.rootPath}>{tree.rootName}</span>
      <div className="app-files-actions">
        {isNative && (
          <button
            aria-label="New file in folder"
            className="app-files-icon-button"
            onClick={() => setCreating(open => !open)}
            title="New Markdown file in folder"
            type="button"
          >
            <Icon icon={FilePlus2} size={15} />
          </button>
        )}
        {isNative && (
          <button
            aria-label="Refresh folder"
            className="app-files-icon-button"
            onClick={onRefresh}
            title="Refresh folder"
            type="button"
          >
            <Icon icon={RefreshCw} size={14} />
          </button>
        )}
        <button
          aria-label="Change folder"
          className="app-files-icon-button"
          onClick={onOpenFolder}
          title="Open another folder"
          type="button"
        >
          <Icon icon={FolderOpen} size={15} />
        </button>
      </div>
    </div>

    {creating && (
      <form
        className="app-files-new-form"
        onSubmit={event => { event.preventDefault(); void submitNewFile(); }}
      >
        <input
          ref={newInputRef}
          aria-label="New file name"
          placeholder="notes.md"
          spellCheck={false}
          value={newFileName}
          onChange={event => setNewFileName(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setCreating(false);
              setNewFileName("");
            }
          }}
        />
      </form>
    )}

    <nav className="app-files-tree" aria-label="Folder files">
      {tree.nodes.length ? renderNodes(tree.nodes, 0) : (
        <div className="app-sidebar-empty">
          <span>No Markdown files in this folder.</span>
        </div>
      )}
      {tree.truncated && (
        <p className="app-files-truncated">Showing the first {tree.files.length.toLocaleString()} Markdown files.</p>
      )}
    </nav>
  </div>;
}
