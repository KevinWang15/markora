import CaseSensitive from "@lucide/icons/icons/case-sensitive";
import ChevronDown from "@lucide/icons/icons/chevron-down";
import ChevronUp from "@lucide/icons/icons/chevron-up";
import Replace from "@lucide/icons/icons/replace";
import ReplaceAll from "@lucide/icons/icons/replace-all";
import Search from "@lucide/icons/icons/search";
import WholeWord from "@lucide/icons/icons/whole-word";
import X from "@lucide/icons/icons/x";
import { useEffect, useRef } from "react";
import { Icon } from "./Icon";
import type { SearchOptions, SearchResults } from "./search";

export function formatFindCount(query: string, results: SearchResults, index: number) {
  if (results.truncated) return `${results.matches.length}+ matches`;
  if (index >= 0 && index < results.matches.length) return `${index + 1} of ${results.matches.length}`;
  if (query && !results.matches.length) return "No results";
  return query ? `${results.matches.length} ${results.matches.length === 1 ? "match" : "matches"}` : "";
}

function FindToggle({ checked, icon, label, onChange }: Readonly<{
  checked: boolean; icon: Parameters<typeof Icon>[0]["icon"]; label: string; onChange: (checked: boolean) => void;
}>) {
  return <button aria-checked={checked} aria-label={label} className="app-find-toggle" onClick={() => onChange(!checked)}
    onMouseDown={event => event.preventDefault()} role="checkbox" title={label} type="button">
    <Icon icon={icon} size={16} />
  </button>;
}

export function FindBar({ options, onOptions, replacement, onReplacement, results, index, focusRequest, onNext, onReplace, onClose }: {
  options: SearchOptions; onOptions: (options: SearchOptions) => void;
  replacement: string; onReplacement: (text: string) => void;
  results: SearchResults; index: number; focusRequest: number;
  onNext: (direction: 1 | -1) => void; onReplace: (all: boolean) => void; onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [focusRequest]);
  const count = formatFindCount(options.query, results, index);
  const empty = Boolean(options.query) && !results.matches.length;
  return <div className="app-find-bar" role="search" aria-label="Find and replace" onKeyDown={event => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement && event.target.getAttribute("role") !== "checkbox")) {
      event.preventDefault(); onNext(event.shiftKey ? -1 : 1);
    }
  }}>
    <div className="app-find-row">
      <div className="app-find-field" data-empty={empty || undefined}>
        <Icon icon={Search} size={15} />
        <input ref={input} aria-label="Find text" placeholder="Find in document" spellCheck={false} value={options.query}
          onChange={event => onOptions({ ...options, query: event.target.value })} />
        <span className="app-find-count" role="status" aria-live="polite">{count}</span>
        <FindToggle checked={options.caseSensitive} icon={CaseSensitive} label="Match case"
          onChange={caseSensitive => onOptions({ ...options, caseSensitive })} />
        <FindToggle checked={options.wholeWord} icon={WholeWord} label="Whole word"
          onChange={wholeWord => onOptions({ ...options, wholeWord })} />
      </div>
      <div className="app-find-actions">
        <button className="app-find-icon" type="button" disabled={!results.matches.length} onClick={() => onNext(-1)}
          aria-label="Previous match" title="Previous match (Shift+Enter)"><Icon icon={ChevronUp} size={17} /></button>
        <button className="app-find-icon" type="button" disabled={!results.matches.length} onClick={() => onNext(1)}
          aria-label="Next match" title="Next match (Enter)"><Icon icon={ChevronDown} size={17} /></button>
        <button className="app-find-icon" type="button" onClick={onClose} aria-label="Close find and replace"
          title="Close (Esc)"><Icon icon={X} size={17} /></button>
      </div>
    </div>
    <div className="app-find-row">
      <div className="app-find-field">
        <Icon icon={Replace} size={15} />
        <input aria-label="Replacement text" placeholder="Replace with" spellCheck={false} value={replacement}
          onChange={event => onReplacement(event.target.value)} />
      </div>
      <div className="app-find-actions">
        <button className="app-find-text-button" type="button" disabled={index < 0 || !results.matches.length}
          onClick={() => onReplace(false)}>Replace</button>
        <button className="app-find-text-button" type="button" disabled={!results.matches.length || results.truncated}
          onClick={() => onReplace(true)} title="Replace every match as one undo step">
          <Icon icon={ReplaceAll} size={15} />Replace all</button>
      </div>
    </div>
    {results.truncated && <p className="app-find-note">Refine your search to navigate or replace beyond the first {results.matches.length.toLocaleString()} matches.</p>}
  </div>;
}
