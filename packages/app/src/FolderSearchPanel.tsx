import CaseSensitive from "@lucide/icons/icons/case-sensitive";
import ChevronDown from "@lucide/icons/icons/chevron-down";
import ChevronRight from "@lucide/icons/icons/chevron-right";
import FileText from "@lucide/icons/icons/file-text";
import FolderOpen from "@lucide/icons/icons/folder-open";
import Search from "@lucide/icons/icons/search";
import TextSearch from "@lucide/icons/icons/text-search";
import WholeWord from "@lucide/icons/icons/whole-word";
import X from "@lucide/icons/icons/x";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FolderSearchFile, FolderSearchLine, FolderSearchOptions, FolderSearchResult } from "./folderSearch";
import { Icon } from "./Icon";

export type FolderSearchScope = Readonly<{ path: string; label: string }>;

function highlight(line: FolderSearchLine): ReactNode[] {
  const parts: ReactNode[] = [];
  let cursor = 0;
  line.ranges.forEach(([start, end], index) => {
    if (start > cursor) parts.push(line.text.slice(cursor, start));
    parts.push(<mark key={index}>{line.text.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < line.text.length) parts.push(line.text.slice(cursor));
  return parts;
}

function folderOf(relativePath: string) {
  const index = relativePath.lastIndexOf("/");
  return index > 0 ? relativePath.slice(0, index) : "";
}

/** "Search in Folder": literal search across the workspace (or a sub-folder), results
 * grouped by file; picking a line opens the file and selects that occurrence. */
export function FolderSearchPanel({
  rootName,
  hasFolder,
  scope,
  focusToken,
  onClearScope,
  onSearch,
  onOpenResult,
  onOpenFolder,
}: Readonly<{
  rootName: string | null;
  hasFolder: boolean;
  scope: FolderSearchScope | null;
  focusToken: number;
  onClearScope: () => void;
  onSearch: (options: FolderSearchOptions) => Promise<FolderSearchResult>;
  onOpenResult: (file: FolderSearchFile, line: FolderSearchLine, options: FolderSearchOptions) => void;
  onOpenFolder: () => void;
}>) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [result, setResult] = useState<FolderSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsedFiles, setCollapsedFiles] = useState<ReadonlySet<string>>(() => new Set());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sequenceRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusToken]);

  const options: FolderSearchOptions = { query, caseSensitive, wholeWord };

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    if (!query.trim() || !hasFolder) {
      setResult(null);
      setSearching(false);
      setError(null);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      onSearch({ query, caseSensitive, wholeWord }).then(found => {
        if (sequence !== sequenceRef.current) return;
        setResult(found);
        setError(null);
        setCollapsedFiles(new Set());
      }, cause => {
        if (sequence !== sequenceRef.current) return;
        setError(cause instanceof Error ? cause.message : "Search failed.");
        setResult(null);
      }).finally(() => {
        if (sequence === sequenceRef.current) setSearching(false);
      });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [query, caseSensitive, wholeWord, hasFolder, scope?.path, onSearch]);

  if (!hasFolder) {
    return <div className="app-workspace-empty">
      <div className="app-sidebar-empty">
        <span className="app-sidebar-empty-icon"><Icon icon={TextSearch} size={20} /></span>
        <strong>Search across files</strong>
        <span>Open a folder to search every Markdown file in it.</span>
        <div className="app-workspace-empty-actions">
          <button className="markora-dialog-button markora-dialog-button-primary" onClick={onOpenFolder} type="button">
            Open folder…
          </button>
        </div>
      </div>
    </div>;
  }

  const summary = (() => {
    if (error) return error;
    if (!query.trim()) return null;
    if (!result) return searching ? "Searching…" : null;
    if (!result.totalMatches) return `No results in ${result.searchedFiles.toLocaleString()} ${result.searchedFiles === 1 ? "file" : "files"}`;
    const files = result.files.length;
    return `${result.totalMatches.toLocaleString()} ${result.totalMatches === 1 ? "result" : "results"} in ${files.toLocaleString()} ${files === 1 ? "file" : "files"}${result.truncated ? " (showing first matches)" : ""}`;
  })();

  return <div className="app-search-panel">
    <div className="app-search-panel-controls">
      <div className="app-find-field app-search-panel-field" data-empty={(result && !result.totalMatches && !searching) || undefined}>
        <Icon icon={Search} size={15} />
        <input
          aria-label="Search in folder"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); setQuery(""); }
          }}
          placeholder="Search"
          ref={inputRef}
          spellCheck={false}
          value={query}
        />
        <button aria-checked={caseSensitive} aria-label="Match case" className="app-find-toggle" onClick={() => setCaseSensitive(value => !value)} role="checkbox" title="Match case" type="button">
          <Icon icon={CaseSensitive} size={16} />
        </button>
        <button aria-checked={wholeWord} aria-label="Whole word" className="app-find-toggle" onClick={() => setWholeWord(value => !value)} role="checkbox" title="Whole word" type="button">
          <Icon icon={WholeWord} size={16} />
        </button>
      </div>
      <div className="app-search-scope">
        <Icon icon={FolderOpen} size={13} />
        <span className="app-search-scope-label" title={scope?.path}>{scope ? scope.label : rootName}</span>
        {scope && (
          <button aria-label="Search the whole folder" className="app-search-scope-clear" onClick={onClearScope} title="Search the whole folder" type="button">
            <Icon icon={X} size={12} />
          </button>
        )}
      </div>
      {summary && <p className="app-search-summary" role="status" aria-live="polite">{summary}</p>}
    </div>

    <div className="app-search-results" role="tree" aria-label="Search results">
      {result?.files.map(file => {
        const fileCollapsed = collapsedFiles.has(file.path);
        const folder = folderOf(file.relativePath);
        return <div className="app-search-file" key={file.path} role="treeitem" aria-expanded={!fileCollapsed} aria-selected={false}>
          <button
            className="app-search-file-header"
            onClick={() => setCollapsedFiles(current => {
              const next = new Set(current);
              if (next.has(file.path)) next.delete(file.path); else next.add(file.path);
              return next;
            })}
            title={file.path}
            type="button"
          >
            <Icon icon={fileCollapsed ? ChevronRight : ChevronDown} size={14} />
            <Icon icon={FileText} size={14} />
            <span className="app-search-file-name">{file.name}</span>
            {folder && <span className="app-search-file-folder">{folder}</span>}
            <span className="app-search-file-count">{file.matchCount}</span>
          </button>
          {!fileCollapsed && <div role="group">
            {file.lines.map(line => {
              const key = `${file.path}:${line.line}`;
              return <button
                className="app-search-line"
                data-active={activeKey === key || undefined}
                key={key}
                onClick={() => { setActiveKey(key); onOpenResult(file, line, options); }}
                role="treeitem"
                aria-selected={activeKey === key}
                title={`Line ${line.line}`}
                type="button"
              >
                <span className="app-search-line-number">{line.line}</span>
                <span className="app-search-line-text">{highlight(line)}</span>
              </button>;
            })}
          </div>}
        </div>;
      })}
    </div>
  </div>;
}
