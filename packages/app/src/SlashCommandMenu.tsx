import FileCode from "@lucide/icons/icons/file-code";
import FileText from "@lucide/icons/icons/file-text";
import GitBranch from "@lucide/icons/icons/git-branch";
import Heading1 from "@lucide/icons/icons/heading-1";
import Heading2 from "@lucide/icons/icons/heading-2";
import Heading3 from "@lucide/icons/icons/heading-3";
import ImagePlus from "@lucide/icons/icons/image-plus";
import Info from "@lucide/icons/icons/info";
import Lightbulb from "@lucide/icons/icons/lightbulb";
import List from "@lucide/icons/icons/list";
import ListOrdered from "@lucide/icons/icons/list-ordered";
import ListTodo from "@lucide/icons/icons/list-todo";
import Minus from "@lucide/icons/icons/minus";
import Quote from "@lucide/icons/icons/quote";
import Sigma from "@lucide/icons/icons/sigma";
import Table2 from "@lucide/icons/icons/table-2";
import TriangleAlert from "@lucide/icons/icons/triangle-alert";
import Workflow from "@lucide/icons/icons/workflow";
import { useEffect, useRef } from "react";
import { Icon } from "./Icon";
import type { SlashCommandId, SlashCommandItem } from "./slashCommands";

const SLASH_ICONS: Readonly<Record<SlashCommandId, typeof Heading1>> = {
  heading1: Heading1,
  heading2: Heading2,
  heading3: Heading3,
  taskList: ListTodo,
  bulletList: List,
  orderedList: ListOrdered,
  blockquote: Quote,
  alertNote: Info,
  alertTip: Lightbulb,
  alertWarning: TriangleAlert,
  table: Table2,
  image: ImagePlus,
  codeBlock: FileCode,
  math: Sigma,
  mermaid: GitBranch,
  plantuml: Workflow,
  horizontalRule: Minus,
  frontmatter: FileText,
};

export function SlashCommandMenu({
  items,
  activeIndex,
  position,
  onHover,
  onSelect,
}: Readonly<{
  items: readonly SlashCommandItem[];
  activeIndex: number;
  position: Readonly<{ left: number; top: number; placeAbove: boolean }>;
  onHover: (index: number) => void;
  onSelect: (item: SlashCommandItem) => void;
}>) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!items.length) return null;

  return (
    <div
      ref={listRef}
      aria-label="Insert block"
      className="app-slash-menu"
      data-above={position.placeAbove || undefined}
      role="listbox"
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
      }}
      onMouseDown={(event) => {
        // Keep focus in the editor so selection stays valid until the command runs.
        event.preventDefault();
      }}
    >
      <div className="app-slash-header">Insert block</div>
      {items.map((item, index) => {
        const IconGlyph = SLASH_ICONS[item.id];
        return (
          <button
            aria-selected={index === activeIndex}
            className="app-slash-item"
            data-active={index === activeIndex || undefined}
            key={item.id}
            onClick={() => onSelect(item)}
            onMouseEnter={() => onHover(index)}
            role="option"
            type="button"
          >
            <span className="app-slash-icon" aria-hidden="true">
              <Icon icon={IconGlyph} size={15} />
            </span>
            <span className="app-slash-copy">
              <span className="app-slash-title">{item.title}</span>
              <span className="app-slash-desc">{item.description}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
