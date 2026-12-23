import { createEditor, type CreateEditorOptions, type MarkdownEditor } from "../src";
import {
  createAlertsExtension,
  defaultAlertsMessages,
  type AlertsExtensionOptions,
  type AlertsMessages,
} from "../src/alerts";
import {
  Awareness,
  COLLAB_CURSOR_PALETTE,
  Y,
  createBroadcastChannelSync,
  createCollabExtension,
  createWebSocketSync,
  pickCollabColor,
  pickCollabContrastColor,
  seedYDocFromMarkdown,
  yFragmentToMarkdown,
  type CollabCursorLabelBehavior,
  type CollabPeer,
  type CollabUser,
  type CollabUserInput,
  type WebSocketSyncHandle,
  type WebSocketSyncStatus,
} from "../src/collab";
import {
  createDefaultSlashCommands,
  createSlashCommandIcon,
  createSlashCommandsExtension,
  detectSlashQuery,
  filterSlashCommands,
  type SlashCommandActiveState,
  type SlashCommandItem,
  type SlashCommandsOptions,
} from "../src/slash";

const host = document.createElement("div");

// Callouts & slashCommands root options
const alertsOptions: AlertsExtensionOptions = {
  messages: {
    convertToQuoteLabel: "Convert to blockquote",
    removeAlertLabel: "Unwrap callout",
  },
};
const defaultAlertStrings: AlertsMessages = defaultAlertsMessages;
void defaultAlertStrings;

const slashItem: SlashCommandItem = {
  id: "custom-note",
  label: "Custom note",
  group: "Custom",
  icon: "sparkles",
  tone: "purple",
  keywords: ["custom", "note"],
  isVisible: ({ editor, state }) => editor.view.editable && state.doc.childCount > 0,
  isEnabled: ({ state }) => state.selection.empty,
  run: ({ deleteTrigger, editor }) => {
    deleteTrigger();
    return editor.commands.toggleBlockquote();
  },
};

const slashOptions: SlashCommandsOptions = {
  extraItems: [slashItem],
  exclude: ["link"],
  placeholder: "Search commands",
  renderMenu: ({ state, select, setActiveIndex, close }) => {
    const snapshot: SlashCommandActiveState | null = state;
    if (snapshot && snapshot.items[0]) {
      setActiveIndex(0);
      select(snapshot.items[0]);
    }
    close();
  },
};

const rootOptions: CreateEditorOptions = {
  element: host,
  callouts: alertsOptions,
  slashCommands: slashOptions,
};
void rootOptions;

const editorWithoutCallouts: MarkdownEditor = createEditor({
  element: host,
  callouts: false,
  slashCommands: true,
});
void editorWithoutCallouts;

// Slash extension API
const builtInSlashItems: readonly SlashCommandItem[] = createDefaultSlashCommands();
const filteredSlashItems: readonly SlashCommandItem[] = filterSlashCommands("note", builtInSlashItems);
const queryMatch = detectSlashQuery("/note", { allowInline: false });
const iconNode: Node = createSlashCommandIcon(document, "divider");
void filteredSlashItems;
void queryMatch;
void iconNode;

const slashExt = createSlashCommandsExtension(slashOptions);
const slashEditor = createEditor({ element: host, extensions: [slashExt] });
const slashHandle = slashEditor.extensions.get(slashExt);
const opened: boolean = slashHandle.commands.open();
const registered: boolean = slashHandle.commands.registerItems([slashItem]);
const isOpen: boolean = slashHandle.state.isOpen();
void opened;
void registered;
void isOpen;

// Alerts subpath API
const alertsExt = createAlertsExtension(alertsOptions);
const alertsEditor = createEditor({ element: host, callouts: false, extensions: [alertsExt] });
const alertsHandle = alertsEditor.extensions.get(alertsExt);
const wrapped: boolean = alertsHandle.commands.wrap("tip");
void wrapped;

// Collab subpath API
const yDoc = new Y.Doc();
const awareness = new Awareness(yDoc);
const user: CollabUser = { name: "Alice", color: "#2563eb" };
const userWithoutColor: CollabUserInput = { name: "Bob" };
const paletteColor: string = COLLAB_CURSOR_PALETTE[0] ?? pickCollabColor("bob");
const contrastText: "#ffffff" | "#000000" = pickCollabContrastColor(paletteColor);
const labelMode: CollabCursorLabelBehavior = "auto";
void userWithoutColor;
void contrastText;
const collabExt = createCollabExtension({
  doc: yDoc,
  awareness,
  user,
  cursors: { labelBehavior: labelMode, labelFadeDelayMs: 2400 },
  onPeersChange: (peers: readonly CollabPeer[]) => {
    void peers;
  },
});
const collabEditor = createEditor({ element: host, extensions: [collabExt] });
const collabHandle = collabEditor.extensions.get(collabExt);
const peers: readonly CollabPeer[] = collabHandle.state.getPeers();
const canUndo: boolean = collabHandle.state.canUndo();
const didUndo: boolean = collabHandle.commands.undo();
const channel = createBroadcastChannelSync(yDoc, awareness, "type-test-room");
channel.destroy();
const wsSync: WebSocketSyncHandle = createWebSocketSync(
  yDoc,
  awareness,
  "wss://example.com/rooms/demo",
  {
    onStatusChange: (status: WebSocketSyncStatus) => {
      void status;
    },
    onSynced: (synced: boolean) => {
      void synced;
    },
  },
);
wsSync.destroy();
void seedYDocFromMarkdown;
void yFragmentToMarkdown;
void peers;
void canUndo;
void didUndo;
