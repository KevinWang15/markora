import ChevronDown from "@lucide/icons/icons/chevron-down";
import ChevronRight from "@lucide/icons/icons/chevron-right";
import ChevronsDownUp from "@lucide/icons/icons/chevrons-down-up";
import FilePlus2 from "@lucide/icons/icons/file-plus";
import FileText from "@lucide/icons/icons/file-text";
import Folder from "@lucide/icons/icons/folder";
import FolderOpen from "@lucide/icons/icons/folder-open";
import FolderPlus from "@lucide/icons/icons/folder-plus";
import RefreshCw from "@lucide/icons/icons/refresh-cw";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
} from "react";
import type { NativeContextMenuItem } from "./desktop";
import { Icon } from "./Icon";
import { dirnameOf, isSameOrInside, topLevelPaths } from "./pathOperations";
import type { WorkspaceNode, WorkspaceTree } from "./workspace";

export type TreeEntryKind = "file" | "folder";

export type WorkspaceTreeActions = Readonly<{
  openFile: (path: string) => void;
  create: (kind: TreeEntryKind, directory: string, name: string) => Promise<string | null>;
  rename: (path: string, newName: string) => Promise<string | null>;
  move: (paths: readonly string[], targetDirectory: string) => Promise<readonly Readonly<{ from: string; to: string }>[]>;
  trash: (paths: readonly string[]) => Promise<void>;
  reveal: (path: string) => void;
  copyPaths: (paths: readonly string[], relative: boolean) => void;
  findInFolder: (path: string) => void;
  showMenu: (items: readonly NativeContextMenuItem[], x: number, y: number) => Promise<string | null> | null;
}>;

type VisibleRow = Readonly<{
  node: WorkspaceNode;
  depth: number;
}>;

type EditingState =
  | Readonly<{ mode: "rename"; path: string }>
  | Readonly<{ mode: "create"; kind: TreeEntryKind; directory: string }>;

const TREE_MIME = "application/x-markora-tree-paths";
const isMac = typeof navigator !== "undefined" && /Mac/u.test(navigator.platform);
const REVEAL_LABEL = isMac ? "Reveal in Finder" : /Win/u.test(typeof navigator !== "undefined" ? navigator.platform : "") ? "Reveal in File Explorer" : "Open Containing Folder";

function flatten(nodes: readonly WorkspaceNode[], collapsed: ReadonlySet<string>, depth = 0, out: VisibleRow[] = []) {
  for (const node of nodes) {
    out.push({ node, depth });
    if (node.kind === "folder" && !collapsed.has(node.path)) flatten(node.children, collapsed, depth + 1, out);
  }
  return out;
}

function findNode(nodes: readonly WorkspaceNode[], path: string): WorkspaceNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.kind === "folder" && isSameOrInside(node.path, path)) {
      const found = findNode(node.children, path);
      if (found) return found;
    }
  }
  return null;
}

function InlineNameInput({
  initial,
  depth,
  kind,
  onCommit,
  onCancel,
}: Readonly<{
  initial: string;
  depth: number;
  kind: TreeEntryKind;
  onCommit: (value: string) => void;
  onCancel: () => void;
}>) {
  const inputRef = useRef<HTMLInputElement>(null);
  const settledRef = useRef(false);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Select the base name, leaving the extension untouched (VS Code behaviour).
    const dot = kind === "file" ? initial.lastIndexOf(".") : -1;
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, []);
  const settle = (commit: boolean) => {
    if (settledRef.current) return;
    settledRef.current = true;
    const value = inputRef.current?.value ?? "";
    if (commit && value.trim() && value.trim() !== initial) onCommit(value);
    else onCancel();
  };
  return <div className="app-tree-item app-tree-editing" style={{ "--tree-depth": Math.min(depth, 8) } as CSSProperties}>
    <span className="app-tree-twisty" aria-hidden="true" />
    <Icon icon={kind === "folder" ? Folder : FileText} size={15} />
    <input
      aria-label={kind === "folder" ? "Folder name" : "File name"}
      className="app-tree-input"
      defaultValue={initial}
      onBlur={() => settle(true)}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Enter") { event.preventDefault(); settle(true); }
        else if (event.key === "Escape") { event.preventDefault(); settle(false); }
      }}
      ref={inputRef}
      spellCheck={false}
    />
  </div>;
}

export function WorkspaceTreeView({
  tree,
  currentPath,
  currentFolderHint,
  isNative,
  revealRequest,
  actions,
  onOpenFolder,
  onOpenFolderPath,
  onRefresh,
}: Readonly<{
  tree: WorkspaceTree | null;
  currentPath: string | null;
  currentFolderHint: Readonly<{ name: string; path: string }> | null;
  isNative: boolean;
  /** Select, expand to and scroll to a path (e.g. "Reveal in Sidebar"). */
  revealRequest: Readonly<{ path: string; token: number }> | null;
  actions: WorkspaceTreeActions;
  onOpenFolder: () => void;
  onOpenFolderPath: (path: string) => void;
  onRefresh: () => void;
}>) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const draggedRef = useRef<readonly string[] | null>(null);
  const expandTimerRef = useRef<{ path: string; timer: number } | null>(null);

  useEffect(() => {
    setCollapsed(new Set());
    setSelected(new Set());
    setAnchor(null);
    setFocusPath(null);
    setEditing(null);
  }, [tree?.rootPath]);

  const rows = useMemo(() => (tree ? flatten(tree.nodes, collapsed) : []), [tree, collapsed]);
  const rowIndex = useMemo(() => new Map(rows.map((row, index) => [row.node.path, index])), [rows]);

  // Drop selection entries that disappeared after a refresh/move/delete.
  useEffect(() => {
    if (!tree) return;
    setSelected(current => {
      const kept = [...current].filter(path => findNode(tree.nodes, path));
      return kept.length === current.size ? current : new Set(kept);
    });
    setFocusPath(current => (current && !findNode(tree.nodes, current) ? null : current));
  }, [tree]);

  const expandTo = useCallback((path: string) => {
    if (!tree) return;
    setCollapsed(current => {
      const next = new Set(current);
      let changed = false;
      for (const folder of current) {
        if (folder !== path && isSameOrInside(folder, path)) { next.delete(folder); changed = true; }
      }
      return changed ? next : current;
    });
  }, [tree]);

  const scrollToPath = useCallback((path: string) => {
    window.requestAnimationFrame(() => {
      const element = treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
      element?.scrollIntoView({ block: "nearest" });
    });
  }, []);

  // Follow the active document like VS Code's "auto reveal".
  useEffect(() => {
    if (!currentPath || !tree || !isSameOrInside(tree.rootPath, currentPath)) return;
    expandTo(currentPath);
    scrollToPath(currentPath);
  }, [currentPath, tree?.rootPath]);

  useEffect(() => {
    if (!revealRequest || !tree) return;
    expandTo(revealRequest.path);
    setSelected(new Set([revealRequest.path]));
    setAnchor(revealRequest.path);
    setFocusPath(revealRequest.path);
    scrollToPath(revealRequest.path);
    treeRef.current?.focus({ preventScroll: true });
  }, [revealRequest?.token]);

  useEffect(() => () => {
    if (expandTimerRef.current) window.clearTimeout(expandTimerRef.current.timer);
  }, []);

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

  const toggleFolder = (folderPath: string, open?: boolean) => {
    setCollapsed(previous => {
      const next = new Set(previous);
      const isOpen = !next.has(folderPath);
      if (open ?? !isOpen) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const selectOnly = (path: string) => {
    setSelected(new Set([path]));
    setAnchor(path);
    setFocusPath(path);
  };

  const selectRange = (from: string | null, to: string, additive: boolean) => {
    const start = from !== null ? rowIndex.get(from) : undefined;
    const end = rowIndex.get(to);
    if (start === undefined || end === undefined) { selectOnly(to); return; }
    const [lo, hi] = start <= end ? [start, end] : [end, start];
    const range = rows.slice(lo, hi + 1).map(row => row.node.path);
    setSelected(current => new Set(additive ? [...current, ...range] : range));
    setFocusPath(to);
  };

  const directoryFor = (path: string) => {
    const node = findNode(tree.nodes, path);
    return node?.kind === "folder" ? node.path : dirnameOf(path);
  };

  const beginCreate = (kind: TreeEntryKind, directory: string) => {
    if (!isNative) return;
    if (directory !== tree.rootPath) {
      expandTo(directory);
      toggleFolder(directory, true);
    }
    setEditing({ mode: "create", kind, directory });
  };

  const beginRename = (path: string) => {
    if (!isNative) return;
    selectOnly(path);
    setEditing({ mode: "rename", path });
  };

  const trashSelection = (paths: readonly string[]) => {
    if (!isNative || !paths.length) return;
    void actions.trash(topLevelPaths(paths));
  };

  const commitEdit = async (value: string) => {
    const state = editing;
    setEditing(null);
    if (!state) return;
    if (state.mode === "rename") {
      const renamed = await actions.rename(state.path, value);
      if (renamed) selectOnly(renamed);
    } else {
      const created = await actions.create(state.kind, state.directory, value);
      if (created) { selectOnly(created); scrollToPath(created); }
    }
    treeRef.current?.focus({ preventScroll: true });
  };

  const handleRowClick = (event: MouseEvent, row: VisibleRow) => {
    const path = row.node.path;
    treeRef.current?.focus({ preventScroll: true });
    if (event.shiftKey) {
      selectRange(anchor, path, event.ctrlKey || event.metaKey);
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      setSelected(current => {
        const next = new Set(current);
        if (next.has(path)) next.delete(path); else next.add(path);
        return next;
      });
      setAnchor(path);
      setFocusPath(path);
      return;
    }
    selectOnly(path);
    if (row.node.kind === "folder") toggleFolder(path);
    else actions.openFile(path);
  };

  const showRowMenu = async (event: MouseEvent, row: VisibleRow | null) => {
    event.preventDefault();
    event.stopPropagation();
    let targets: string[];
    if (row && selected.has(row.node.path)) {
      targets = [...selected];
      setFocusPath(row.node.path);
    } else if (row) {
      selectOnly(row.node.path);
      targets = [row.node.path];
    } else {
      setSelected(new Set());
      targets = [];
    }
    const single = targets.length === 1 ? findNode(tree.nodes, targets[0]) : null;
    const contextDirectory = row ? directoryFor(row.node.path) : tree.rootPath;
    const items: NativeContextMenuItem[] = [];
    if (single?.kind === "file") items.push({ type: "action", id: "open", label: "Open" }, { type: "separator" });
    items.push(
      { type: "action", id: "newFile", label: "New File…", enabled: isNative },
      { type: "action", id: "newFolder", label: "New Folder…", enabled: isNative },
      { type: "separator" },
    );
    if (targets.length) {
      items.push(
        { type: "action", id: "reveal", label: REVEAL_LABEL, enabled: isNative && targets.length === 1 },
        { type: "separator" },
        { type: "action", id: "copyPath", label: targets.length > 1 ? "Copy Paths" : "Copy Path", shortcut: isMac ? "⌥⌘C" : "Shift+Alt+C" },
        { type: "action", id: "copyRelativePath", label: targets.length > 1 ? "Copy Relative Paths" : "Copy Relative Path" },
        { type: "separator" },
      );
    }
    items.push({
      type: "action",
      id: "findInFolder",
      label: "Find in Folder…",
      enabled: !targets.length || single?.kind === "folder",
    });
    if (!targets.length) {
      items.push(
        { type: "separator" },
        { type: "action", id: "refresh", label: "Refresh", enabled: isNative },
        { type: "action", id: "collapseAll", label: "Collapse All" },
        { type: "action", id: "revealRoot", label: REVEAL_LABEL, enabled: isNative },
      );
    } else {
      items.push(
        { type: "separator" },
        { type: "action", id: "rename", label: "Rename…", shortcut: isMac ? "Enter" : "F2", enabled: isNative && targets.length === 1 },
        {
          type: "action",
          id: "delete",
          label: targets.length > 1 ? `Delete ${targets.length} Items` : "Delete",
          shortcut: isMac ? "⌘⌫" : "Delete",
          enabled: isNative,
        },
      );
    }
    const choice = await actions.showMenu(items, event.clientX, event.clientY);
    switch (choice) {
      case "open": if (single) actions.openFile(single.path); break;
      case "newFile": beginCreate("file", contextDirectory); break;
      case "newFolder": beginCreate("folder", contextDirectory); break;
      case "reveal": actions.reveal(targets[0]); break;
      case "revealRoot": actions.reveal(tree.rootPath); break;
      case "copyPath": actions.copyPaths(targets, false); break;
      case "copyRelativePath": actions.copyPaths(targets, true); break;
      case "findInFolder": actions.findInFolder(single?.kind === "folder" ? single.path : tree.rootPath); break;
      case "refresh": onRefresh(); break;
      case "collapseAll": setCollapsed(new Set(rows.filter(r => r.node.kind === "folder").map(r => r.node.path))); break;
      case "rename": if (single) beginRename(single.path); break;
      case "delete": trashSelection(targets); break;
      default: break;
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (editing || event.nativeEvent.isComposing) return;
    const index = focusPath !== null ? rowIndex.get(focusPath) ?? -1 : -1;
    const row = index >= 0 ? rows[index] : null;
    const moveTo = (next: number) => {
      const target = rows[Math.max(0, Math.min(rows.length - 1, next))];
      if (!target) return;
      if (event.shiftKey) selectRange(anchor ?? focusPath, target.node.path, false);
      else selectOnly(target.node.path);
      scrollToPath(target.node.path);
    };
    const mod = event.ctrlKey || event.metaKey;
    if (event.key === "ArrowDown") { event.preventDefault(); moveTo(index + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); moveTo(index < 0 ? rows.length - 1 : index - 1); }
    else if (event.key === "Home") { event.preventDefault(); moveTo(0); }
    else if (event.key === "End") { event.preventDefault(); moveTo(rows.length - 1); }
    else if (event.key === "ArrowRight" && row?.node.kind === "folder") {
      event.preventDefault();
      if (collapsed.has(row.node.path)) toggleFolder(row.node.path, true);
      else if (row.node.children.length) moveTo(index + 1);
    } else if (event.key === "ArrowLeft" && row) {
      event.preventDefault();
      if (row.node.kind === "folder" && !collapsed.has(row.node.path)) toggleFolder(row.node.path, false);
      else {
        const parent = dirnameOf(row.node.path);
        if (rowIndex.has(parent)) moveTo(rowIndex.get(parent)!);
      }
    } else if (event.key === "Enter" && row && !isMac) {
      event.preventDefault();
      if (row.node.kind === "folder") toggleFolder(row.node.path);
      else actions.openFile(row.node.path);
    } else if ((event.key === "F2" || (isMac && event.key === "Enter")) && row) {
      event.preventDefault();
      beginRename(row.node.path);
    } else if ((event.key === "Delete" || (isMac && mod && event.key === "Backspace")) && selected.size) {
      event.preventDefault();
      trashSelection([...selected]);
    } else if (mod && event.key.toLowerCase() === "a") {
      event.preventDefault();
      setSelected(new Set(rows.map(r => r.node.path)));
    } else if (event.key === "Escape" && selected.size) {
      event.preventDefault();
      setSelected(new Set());
    } else if (event.altKey && event.shiftKey && event.code === "KeyC" && selected.size) {
      event.preventDefault();
      actions.copyPaths([...selected], false);
    }
  };

  // ── Drag and drop: move selected entries into a folder ───────────────────────────
  const validDropTarget = (directory: string) => {
    const dragged = draggedRef.current;
    if (!dragged?.length) return false;
    if (dragged.some(path => isSameOrInside(path, directory))) return false;
    return dragged.some(path => dirnameOf(path) !== directory);
  };

  const scheduleAutoExpand = (folderPath: string | null) => {
    if (expandTimerRef.current?.path === folderPath) return;
    if (expandTimerRef.current) window.clearTimeout(expandTimerRef.current.timer);
    expandTimerRef.current = null;
    if (!folderPath || !collapsed.has(folderPath)) return;
    expandTimerRef.current = {
      path: folderPath,
      timer: window.setTimeout(() => {
        toggleFolder(folderPath, true);
        expandTimerRef.current = null;
      }, 650),
    };
  };

  const handleDragStart = (event: DragEvent<HTMLElement>, row: VisibleRow) => {
    if (!isNative || editing) { event.preventDefault(); return; }
    const path = row.node.path;
    let paths: string[];
    if (selected.has(path)) paths = topLevelPaths([...selected]);
    else { selectOnly(path); paths = [path]; }
    draggedRef.current = paths;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(TREE_MIME, JSON.stringify(paths));
    if (paths.length > 1) {
      const ghost = document.createElement("div");
      ghost.className = "app-tree-drag-ghost";
      ghost.textContent = `${paths.length} items`;
      document.body.append(ghost);
      event.dataTransfer.setDragImage(ghost, 12, 12);
      window.setTimeout(() => ghost.remove(), 0);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLElement>, directory: string, hoverFolder: string | null) => {
    if (!draggedRef.current || !event.dataTransfer.types.includes(TREE_MIME)) return;
    event.stopPropagation();
    if (!validDropTarget(directory)) {
      event.dataTransfer.dropEffect = "none";
      setDropTarget(null);
      scheduleAutoExpand(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTarget(current => (current === directory ? current : directory));
    scheduleAutoExpand(hoverFolder);
  };

  const handleDrop = async (event: DragEvent<HTMLElement>, directory: string) => {
    const dragged = draggedRef.current;
    if (!dragged || !event.dataTransfer.types.includes(TREE_MIME)) return;
    event.preventDefault();
    event.stopPropagation();
    const valid = validDropTarget(directory);
    draggedRef.current = null;
    setDropTarget(null);
    scheduleAutoExpand(null);
    if (!valid) return;
    const moves = await actions.move(dragged, directory);
    if (moves.length) {
      setSelected(new Set(moves.map(move => move.to)));
      setFocusPath(moves[0].to);
      if (directory !== tree.rootPath) toggleFolder(directory, true);
    }
  };

  const endDrag = () => {
    draggedRef.current = null;
    setDropTarget(null);
    scheduleAutoExpand(null);
  };

  const renderCreateRow = (directory: string, depth: number) => (
    editing?.mode === "create" && editing.directory === directory
      ? <InlineNameInput
          depth={depth}
          initial=""
          key={`create:${directory}`}
          kind={editing.kind}
          onCancel={() => setEditing(null)}
          onCommit={value => { void commitEdit(value); }}
        />
      : null
  );

  const items: ReactElement[] = [];
  const rootCreate = renderCreateRow(tree.rootPath, 0);
  if (rootCreate) items.push(rootCreate);
  for (const row of rows) {
    const { node, depth } = row;
    const isFolder = node.kind === "folder";
    const isOpen = isFolder && !collapsed.has(node.path);
    if (editing?.mode === "rename" && editing.path === node.path) {
      items.push(<InlineNameInput
        depth={depth}
        initial={node.name}
        key={`rename:${node.path}`}
        kind={node.kind}
        onCancel={() => { setEditing(null); treeRef.current?.focus({ preventScroll: true }); }}
        onCommit={value => { void commitEdit(value); }}
      />);
    } else {
      const directory = isFolder ? node.path : dirnameOf(node.path);
      items.push(<div
        aria-expanded={isFolder ? isOpen : undefined}
        aria-level={depth + 1}
        aria-selected={selected.has(node.path)}
        className={`app-tree-item ${isFolder ? "app-tree-folder" : "app-tree-file"}`}
        data-current={!isFolder && node.path === currentPath ? true : undefined}
        data-drop-zone={dropTarget !== null && dropTarget !== tree.rootPath && isSameOrInside(dropTarget, node.path) ? true : undefined}
        data-focused={focusPath === node.path ? true : undefined}
        data-path={node.path}
        draggable={isNative}
        id={`tree-${rowIndex.get(node.path)}`}
        key={node.path}
        onClick={event => handleRowClick(event, row)}
        onContextMenu={event => { void showRowMenu(event, row); }}
        onDragEnd={endDrag}
        onDragOver={event => handleDragOver(event, directory, isFolder ? node.path : null)}
        onDragStart={event => handleDragStart(event, row)}
        onDrop={event => { void handleDrop(event, directory); }}
        role="treeitem"
        style={{ "--tree-depth": Math.min(depth, 8) } as CSSProperties}
        title={node.relativePath}
      >
        <span className="app-tree-twisty" aria-hidden="true">
          {isFolder && <Icon icon={isOpen ? ChevronDown : ChevronRight} size={14} />}
        </span>
        <Icon icon={isFolder ? (isOpen ? FolderOpen : Folder) : FileText} size={15} />
        <span className="app-tree-label">{node.name}</span>
      </div>);
    }
    if (isFolder && isOpen) {
      const create = renderCreateRow(node.path, depth + 1);
      if (create) items.push(create);
    }
  }

  const focusedIndex = focusPath !== null ? rowIndex.get(focusPath) : undefined;

  return <div className="app-files">
    <div className="app-files-header" onContextMenu={event => { void showRowMenu(event, null); }}>
      <span className="app-files-root" title={tree.rootPath}>{tree.rootName}</span>
      <div className="app-files-actions">
        {isNative && (
          <button aria-label="New file in folder" className="app-files-icon-button" onClick={() => beginCreate("file", focusPath ? directoryFor(focusPath) : tree.rootPath)} title="New File…" type="button">
            <Icon icon={FilePlus2} size={15} />
          </button>
        )}
        {isNative && (
          <button aria-label="New folder" className="app-files-icon-button" onClick={() => beginCreate("folder", focusPath ? directoryFor(focusPath) : tree.rootPath)} title="New Folder…" type="button">
            <Icon icon={FolderPlus} size={15} />
          </button>
        )}
        {isNative && (
          <button aria-label="Refresh folder" className="app-files-icon-button" onClick={onRefresh} title="Refresh" type="button">
            <Icon icon={RefreshCw} size={14} />
          </button>
        )}
        <button aria-label="Collapse folders" className="app-files-icon-button" onClick={() => setCollapsed(new Set(rows.filter(r => r.node.kind === "folder").map(r => r.node.path)))} title="Collapse All" type="button">
          <Icon icon={ChevronsDownUp} size={15} />
        </button>
        <button aria-label="Change folder" className="app-files-icon-button" onClick={onOpenFolder} title="Open another folder" type="button">
          <Icon icon={FolderOpen} size={15} />
        </button>
      </div>
    </div>

    <div
      aria-activedescendant={focusedIndex !== undefined ? `tree-${focusedIndex}` : undefined}
      aria-label="Folder files"
      aria-multiselectable="true"
      className="app-files-tree"
      data-drop-root={dropTarget === tree.rootPath || undefined}
      onClick={event => { if (event.target === event.currentTarget) setSelected(new Set()); }}
      onContextMenu={event => { if (event.target === event.currentTarget) void showRowMenu(event, null); }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setDropTarget(null); scheduleAutoExpand(null); }
      }}
      onDragOver={event => handleDragOver(event, tree.rootPath, null)}
      onDrop={event => { void handleDrop(event, tree.rootPath); }}
      onFocus={() => { if (focusPath === null && rows.length) setFocusPath(currentPath && rowIndex.has(currentPath) ? currentPath : rows[0].node.path); }}
      onKeyDown={handleKeyDown}
      ref={treeRef}
      role="tree"
      tabIndex={0}
    >
      {items.length ? items : (
        <div className="app-sidebar-empty">
          <span>No Markdown files in this folder.</span>
        </div>
      )}
      {tree.truncated && (
        <p className="app-files-truncated">Showing the first {tree.files.length.toLocaleString()} Markdown files.</p>
      )}
    </div>
  </div>;
}
