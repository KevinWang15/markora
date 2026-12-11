import { Fragment, type Node as ProseMirrorNode, type Schema } from "prosemirror-model";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import {
  getTransferData,
  getTransferredFiles,
  hasTransferredFiles,
} from "./fileTransferGuard";
import type {
  MarkdownEditorAssetEventReason,
  MarkdownEditorAssets,
  MarkdownEditorAssetUploadError,
  MarkdownEditorAssetUploadErrorCode,
  MarkdownEditorAssetUploadResult,
  MarkdownEditorAssetUploadSnapshot,
  MarkdownEditorAssetTransferKind,
} from "./resourceApi";
import {
  assetMimeTypeIsAllowed,
  sanitizeResourceUrl,
  type NormalizedMarkdownEditorResources,
} from "./resourcePolicy";
import { setBuiltinMarkdownEditorTransactionOrigin } from "./transactionOrigin";
import {
  defaultMarkdownEditorMessages,
  type MarkdownEditorMessages,
} from "./editorMessages";
import type { UploadedImagePreviewHandoff } from "./imagePreviewHandoff";

type UploadAnchor = Readonly<{
  batchId: string;
  from: number;
  id: string;
  index: number;
  to: number;
}>;

type UploadAnchorState = ReadonlyMap<string, UploadAnchor>;

type UploadAnchorMeta =
  | Readonly<{ anchors: readonly UploadAnchor[]; type: "add" }>
  | Readonly<{ ids: readonly string[]; type: "complete" }>
  | Readonly<{ id: string; type: "remove" }>
  | Readonly<{ type: "refresh" }>;

type NormalizedUploadResult = Readonly<{
  alt: string | null;
  kind: "image";
  title: string | null;
  url: string;
}> | Readonly<{
  kind: "link";
  label: string;
  title: string | null;
  url: string;
}>;

type UploadWidgetElements = {
  labelEl: HTMLSpanElement;
  progressBar: HTMLSpanElement | null;
  progressFill: HTMLSpanElement | null;
};

type UploadTask = {
  attempt: number;
  batchId: string;
  controller: AbortController | null;
  error: MarkdownEditorAssetUploadError | undefined;
  file: File;
  id: string;
  index: number;
  previewUrl: string | null | undefined;
  progress: number | null;
  result: NormalizedUploadResult | null;
  source: MarkdownEditorAssetTransferKind;
  status: "failed" | "ready" | "uploading";
  transitioning: boolean;
  widgetDom: UploadWidgetElements | null;
};

export type CreateAssetUploadControllerOptions = {
  assertActive: (operation: string) => void;
  emit: (
    reason: MarkdownEditorAssetEventReason,
    upload: MarkdownEditorAssetUploadSnapshot,
  ) => void;
  getView: () => EditorView | null;
  isActive: () => boolean;
  messages?: Pick<
    MarkdownEditorMessages,
    "assetUploadFailedLabel" | "assetUploadingLabel" | "uploadedFileLabel"
  >;
  ownerWindow: Window & typeof globalThis;
  previewHandoff?: UploadedImagePreviewHandoff;
  reportUnhandled: (error: unknown) => void;
  resources: NormalizedMarkdownEditorResources;
  schema: Schema;
};

const uploadAnchorKey = new PluginKey<UploadAnchorState>("markoraAssetUploads");

function createUploadAnchorStateSpec() {
  return {
    init: () => new Map() as UploadAnchorState,
    apply(transaction: Transaction, previous: UploadAnchorState) {
      const meta = transaction.getMeta(uploadAnchorKey) as UploadAnchorMeta | undefined;
      const next = new Map<string, UploadAnchor>();

      for (const anchor of previous.values()) {
        if (meta?.type === "complete" && meta.ids.includes(anchor.id)) {
          continue;
        }

        if (transaction.docChanged) {
          const from = transaction.mapping.map(anchor.from, 1);
          const to = anchor.from === anchor.to
            ? from
            : transaction.mapping.map(anchor.to, -1);
          next.set(anchor.id, {
            ...anchor,
            from: Math.min(from, to),
            to: Math.max(from, to),
          });
          continue;
        }

        next.set(anchor.id, anchor);
      }

      if (meta?.type === "remove") {
        next.delete(meta.id);
      } else if (meta?.type === "add") {
        for (const anchor of meta.anchors) {
          next.set(anchor.id, anchor);
        }
      }

      return next;
    },
  };
}

function normalizeOptionalText(value: unknown, name: string) {
  if (value == null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be a string or null.`);
  }
  return value.trim() || null;
}

function normalizeUploadResult(
  resources: NormalizedMarkdownEditorResources,
  file: File,
  result: MarkdownEditorAssetUploadResult,
  uploadedFileLabel: string,
): NormalizedUploadResult {
  if (typeof result !== "object" || result === null || Array.isArray(result)) {
    throw new TypeError("Asset upload results must be objects.");
  }

  if (result.kind !== "image" && result.kind !== "link") {
    throw new RangeError('Asset upload result kind must be "image" or "link".');
  }

  if (typeof result.url !== "string") {
    throw new TypeError("Asset upload result URL must be a string.");
  }

  const url = sanitizeResourceUrl(resources, result.kind, result.url);
  if (!url) {
    throw new RangeError("Asset upload result URL was rejected by the configured resource policy.");
  }

  const title = normalizeOptionalText(result.title, "Asset upload result title");

  if (result.kind === "image") {
    return Object.freeze({
      alt: normalizeOptionalText(result.alt, "Asset upload result alt text") ?? file.name,
      kind: "image" as const,
      title,
      url,
    });
  }

  return Object.freeze({
    kind: "link" as const,
    label: normalizeOptionalText(result.label, "Asset upload result label")
      ?? normalizeOptionalText(file.name, "Asset file name")
      ?? uploadedFileLabel,
    title,
    url,
  });
}

function makeError(
  code: MarkdownEditorAssetUploadErrorCode,
  message: string,
  cause?: unknown,
): MarkdownEditorAssetUploadError {
  return Object.freeze({
    ...(cause === undefined ? {} : { cause }),
    code,
    message,
  });
}

function snapshotFile(file: File) {
  return Object.freeze({
    lastModified: file.lastModified,
    name: file.name,
    size: file.size,
    type: file.type,
  });
}

function snapshotTask(
  task: UploadTask,
  status: MarkdownEditorAssetUploadSnapshot["status"] = task.status === "ready"
    ? "uploading"
    : task.status,
) {
  return Object.freeze({
    ...(task.error ? { error: task.error } : {}),
    file: snapshotFile(task.file),
    id: task.id,
    progress: task.progress,
    source: task.source,
    status,
  }) satisfies MarkdownEditorAssetUploadSnapshot;
}

function createRejectedSnapshot(
  id: string,
  file: File,
  source: MarkdownEditorAssetTransferKind,
  error: MarkdownEditorAssetUploadError,
) {
  return Object.freeze({
    error,
    file: snapshotFile(file),
    id,
    progress: null,
    source,
    status: "rejected" as const,
  });
}

function isFileLike(value: unknown, ownerWindow: Window & typeof globalThis): value is File {
  return (typeof ownerWindow.File === "function" && value instanceof ownerWindow.File)
    || (typeof File === "function" && value instanceof File);
}

function normalizeInputFiles(
  files: Iterable<File> | ArrayLike<File>,
  ownerWindow: Window & typeof globalThis,
): File[] {
  if (files == null || typeof files !== "object") {
    throw new TypeError("Asset upload files must be an iterable or array-like list of File objects.");
  }

  const list = Symbol.iterator in files
    ? Array.from(files as Iterable<unknown>)
    : typeof (files as ArrayLike<unknown>).length === "number"
      ? Array.from(files as ArrayLike<unknown>)
      : null;

  if (!list) {
    throw new TypeError("Asset upload files must be an iterable or array-like list of File objects.");
  }

  for (const item of list) {
    if (!isFileLike(item, ownerWindow)) {
      throw new TypeError("Every entry passed to editor.assets.upload() must be a File.");
    }
  }

  return list as File[];
}

function setDropEffect(event: Event, effect: "copy" | "none") {
  const transfer = getTransferData(event);
  try {
    if (transfer && "dropEffect" in transfer) {
      transfer.dropEffect = effect;
    }
  } catch {
    // Preventing the browser default remains sufficient for protected data.
  }
}

export function createAssetUploadController(
  options: CreateAssetUploadControllerOptions,
) {
  const {
    assertActive,
    emit,
    getView,
    isActive,
    messages = defaultMarkdownEditorMessages,
    ownerWindow,
    previewHandoff,
    reportUnhandled,
    resources,
    schema,
  } = options;
  const uploadOptions = resources.assets;
  const tasks = new Map<string, UploadTask>();
  let nextBatchId = 1;
  let nextUploadId = 1;

  const ensureTaskPreviewUrl = (task: UploadTask): string | null => {
    if (task.previewUrl !== undefined) {
      return task.previewUrl;
    }
    if (
      task.file.type.toLowerCase().startsWith("image/")
      && task.file.size > 0
      && typeof ownerWindow.URL?.createObjectURL === "function"
    ) {
      try {
        task.previewUrl = ownerWindow.URL.createObjectURL(task.file);
        return task.previewUrl;
      } catch {
        // Fall back to text chip when object URLs are unavailable.
      }
    }
    task.previewUrl = null;
    return null;
  };

  const releaseTaskPreview = (task: UploadTask) => {
    if (task.previewUrl && typeof ownerWindow.URL?.revokeObjectURL === "function") {
      try {
        ownerWindow.URL.revokeObjectURL(task.previewUrl);
      } catch {
        // Ignore teardown revocation errors.
      }
    }
    task.previewUrl = null;
    task.widgetDom = null;
  };

  const syncTaskWidgetProgress = (task: UploadTask) => {
    const dom = task.widgetDom;
    if (!dom || task.status !== "uploading") return;
    const fileName = task.file.name.trim() || messages.uploadedFileLabel;
    dom.labelEl.textContent = messages.assetUploadingLabel(Object.freeze({ fileName, progress: task.progress }));
    if (dom.progressBar && dom.progressFill) {
      if (task.progress === null) {
        dom.progressBar.hidden = true;
      } else {
        const percent = Math.round(task.progress * 100);
        dom.progressBar.hidden = false;
        dom.progressBar.setAttribute("aria-valuenow", String(percent));
        dom.progressFill.style.width = `${percent}%`;
      }
    }
  };

  const getAnchor = (id: string) => {
    const view = getView();
    return view ? uploadAnchorKey.getState(view.state)?.get(id) ?? null : null;
  };

  const dispatchMeta = (meta: UploadAnchorMeta) => {
    const view = getView();
    if (!view || view.isDestroyed || !isActive()) {
      return false;
    }

    const transaction = view.state.tr
      .setMeta(uploadAnchorKey, meta)
      .setMeta("addToHistory", false);
    setBuiltinMarkdownEditorTransactionOrigin(transaction, "user");

    try {
      view.dispatch(transaction);
    } catch (error) {
      reportUnhandled(error);
    }

    if (meta.type === "add") {
      return meta.anchors.every((anchor) => Boolean(getAnchor(anchor.id)));
    }
    if (meta.type === "refresh") {
      return true;
    }
    return meta.type === "remove" ? !getAnchor(meta.id) : meta.ids.every((id) => !getAnchor(id));
  };

  const refreshDecorations = () => {
    const view = getView();
    if (!view || view.isDestroyed || !isActive()) {
      return;
    }
    dispatchMeta({ type: "refresh" });
  };

  const setDraggingFiles = (view: EditorView | null, active: boolean) => {
    if (!view || view.isDestroyed) {
      return;
    }
    if (active) {
      view.dom.dataset.mdwFileDrag = "true";
    } else {
      delete view.dom.dataset.mdwFileDrag;
    }
  };

  const failTask = (
    task: UploadTask,
    code: MarkdownEditorAssetUploadErrorCode,
    message: string,
    cause?: unknown,
  ) => {
    if (!tasks.has(task.id)) {
      return;
    }

    const controller = task.controller;
    task.controller = null;
    task.status = "failed";
    task.transitioning = true;
    task.error = makeError(code, message, cause);
    task.result = null;
    controller?.abort();

    if (!tasks.has(task.id)) {
      return;
    }

    task.transitioning = false;
    emit("failed", snapshotTask(task));
    refreshDecorations();
  };

  const createInsertionNode = (
    result: NormalizedUploadResult,
  ): ProseMirrorNode | null => {
    if (result.kind === "image") {
      return schema.nodes.image?.create({
        alt: result.alt,
        src: result.url,
        title: result.title,
      }) ?? null;
    }

    const linkType = schema.marks.link;
    if (!linkType) {
      return null;
    }

    return schema.text(result.label, [linkType.create({
      href: result.url,
      title: result.title,
    })]);
  };

  const flushBatch = (batchId: string) => {
    const batch = [...tasks.values()]
      .filter((task) => task.batchId === batchId)
      .sort((left, right) => left.index - right.index);

    if (batch.length === 0 || batch.some((task) => task.status !== "ready" || !task.result)) {
      return;
    }

    const anchors = batch.map((task) => getAnchor(task.id));
    const firstAnchor = anchors[0];
    if (
      !firstAnchor
      || anchors.some((anchor) => (
        !anchor
        || anchor.from !== firstAnchor.from
        || anchor.to !== firstAnchor.to
      ))
    ) {
      for (const task of batch) {
        failTask(task, "insertion-blocked", "The upload batch no longer has one valid insertion anchor.");
      }
      return;
    }

    const view = getView();
    if (
      !view
      || view.isDestroyed
      || !isActive()
      || !view.editable
      || view.composing
    ) {
      for (const task of batch) {
        failTask(task, "insertion-blocked", "The uploaded asset cannot be inserted in the editor's current state.");
      }
      return;
    }

    let nodes: Array<ProseMirrorNode | null>;
    try {
      nodes = batch.map((task) => createInsertionNode(task.result!));
    } catch (error) {
      for (const task of batch) {
        failTask(task, "insertion-blocked", "The active schema could not create this uploaded asset.", error);
      }
      return;
    }
    if (nodes.some((node) => !node)) {
      for (const task of batch) {
        failTask(task, "insertion-blocked", "The active schema cannot represent this uploaded asset.");
      }
      return;
    }

    let transaction: Transaction;
    try {
      transaction = view.state.tr.replaceWith(
        firstAnchor.from,
        firstAnchor.to,
        Fragment.fromArray(nodes as ProseMirrorNode[]),
      );
    } catch (error) {
      for (const task of batch) {
        failTask(task, "insertion-blocked", "The upload anchor no longer accepts this asset.", error);
      }
      return;
    }

    if (!transaction.docChanged) {
      for (const task of batch) {
        failTask(task, "insertion-blocked", "The upload anchor no longer accepts this asset.");
      }
      return;
    }

    transaction.setMeta(uploadAnchorKey, {
      ids: batch.map((task) => task.id),
      type: "complete",
    } satisfies UploadAnchorMeta);
    setBuiltinMarkdownEditorTransactionOrigin(transaction, "user");

    const completed = batch.map((task) => snapshotTask(task, "completed"));
    const unclaimedPreviewCleanups: Array<() => void> = [];
    for (const task of batch) {
      task.controller = null;
      tasks.delete(task.id);
      if (previewHandoff && task.result?.kind === "image" && task.previewUrl) {
        const previewUrl = task.previewUrl;
        task.previewUrl = null;
        task.widgetDom = null;
        unclaimedPreviewCleanups.push(
          previewHandoff.register(task.result.url, previewUrl, () => {
            if (typeof ownerWindow.URL?.revokeObjectURL === "function") {
              ownerWindow.URL.revokeObjectURL(previewUrl);
            }
          }),
        );
      }
    }

    let dispatchError: unknown;
    try {
      view.dispatch(transaction.scrollIntoView());
    } catch (error) {
      dispatchError = error;
    }

    for (const cleanup of unclaimedPreviewCleanups) {
      cleanup();
    }

    if (batch.some((task) => getAnchor(task.id))) {
      for (const task of batch) {
        if (task.previewUrl === null) {
          task.previewUrl = undefined;
        }
        tasks.set(task.id, task);
      }
      for (const task of batch) {
        failTask(task, "insertion-blocked", "The uploaded asset transaction was not accepted.", dispatchError);
      }
      return;
    }

    for (const task of batch) {
      releaseTaskPreview(task);
    }

    for (const upload of completed) {
      emit("completed", upload);
    }

    if (dispatchError !== undefined) {
      reportUnhandled(dispatchError);
    }
  };

  const finishAttempt = (
    task: UploadTask,
    result: MarkdownEditorAssetUploadResult,
    attempt: number,
    controller: AbortController,
  ) => {
    const isCurrentAttempt = () => (
      tasks.get(task.id) === task
      && task.attempt === attempt
      && task.status === "uploading"
      && task.controller === controller
      && !controller.signal.aborted
    );

    if (!isCurrentAttempt()) {
      return;
    }

    let normalizedResult: NormalizedUploadResult;
    try {
      normalizedResult = normalizeUploadResult(
        resources,
        task.file,
        result,
        messages.uploadedFileLabel,
      );
    } catch (error) {
      if (isCurrentAttempt()) {
        failTask(task, "invalid-result", "The asset upload returned an invalid result.", error);
      }
      return;
    }

    if (!isCurrentAttempt()) {
      return;
    }

    task.result = normalizedResult;
    task.controller = null;
    task.error = undefined;
    task.progress = 1;
    task.status = "ready";
    flushBatch(task.batchId);
  };

  const startAttempt = (task: UploadTask, reason: "retried" | "started") => {
    if (!uploadOptions || !tasks.has(task.id) || !isActive() || task.transitioning) {
      return false;
    }

    const view = getView();
    if (!view || view.isDestroyed || !view.editable || view.composing || !getAnchor(task.id)) {
      return false;
    }

    const previousController = task.controller;
    task.controller = null;
    task.transitioning = true;
    previousController?.abort();

    if (
      !tasks.has(task.id)
      || !isActive()
      || view.isDestroyed
      || !view.editable
      || view.composing
      || !getAnchor(task.id)
    ) {
      if (tasks.has(task.id)) {
        task.transitioning = false;
      }
      return false;
    }

    task.transitioning = false;
    task.attempt += 1;
    const attempt = task.attempt;
    const controller = new ownerWindow.AbortController();
    task.controller = controller;
    task.error = undefined;
    task.progress = null;
    task.result = null;
    task.status = "uploading";
    emit(reason, snapshotTask(task));
    if (reason === "retried") {
      refreshDecorations();
    }

    if (
      !tasks.has(task.id)
      || task.attempt !== attempt
      || task.controller !== controller
      || controller.signal.aborted
    ) {
      return false;
    }

    const request = Object.freeze({
      file: task.file,
      id: task.id,
      reportProgress(progress: number) {
        if (!tasks.has(task.id) || task.attempt !== attempt || task.status !== "uploading") {
          return;
        }

        if (typeof progress !== "number" || !Number.isFinite(progress) || progress < 0 || progress > 1) {
          failTask(task, "invalid-result", "Asset upload progress must be a finite number from 0 through 1.");
          return;
        }

        task.progress = progress;
        emit("progress", snapshotTask(task));
        if (task.widgetDom) {
          syncTaskWidgetProgress(task);
        } else {
          refreshDecorations();
        }
      },
      signal: controller.signal,
      source: task.source,
    });

    let pending: MarkdownEditorAssetUploadResult | PromiseLike<MarkdownEditorAssetUploadResult>;
    try {
      pending = uploadOptions.upload(request);
    } catch (error) {
      failTask(task, "upload-failed", "The host asset upload handler failed.", error);
      return false;
    }

    Promise.resolve(pending).then(
      (result) => {
        if (
          tasks.has(task.id)
          && task.attempt === attempt
          && task.status === "uploading"
          && task.controller === controller
          && !controller.signal.aborted
        ) {
          finishAttempt(task, result, attempt, controller);
        }
      },
      (error) => {
        if (
          tasks.has(task.id)
          && task.attempt === attempt
          && task.status === "uploading"
          && task.controller === controller
          && !controller.signal.aborted
        ) {
          failTask(task, "upload-failed", "The host asset upload handler failed.", error);
        }
      },
    );
    return true;
  };

  const cancelInternal = (
    id: string,
    shouldEmit: boolean,
    shouldDispatch: boolean,
    shouldFlushBatch = true,
    allowTransition = false,
  ) => {
    const task = tasks.get(id);
    if (!task || (task.transitioning && !allowTransition)) {
      return false;
    }

    const controller = task.controller;
    const cancelled = snapshotTask(task, "cancelled");
    task.controller = null;
    tasks.delete(id);
    releaseTaskPreview(task);

    if (shouldDispatch) {
      dispatchMeta({ id, type: "remove" });
    }
    controller?.abort();
    if (shouldEmit) {
      emit("cancelled", cancelled);
    }
    if (shouldFlushBatch) {
      flushBatch(task.batchId);
    }
    return true;
  };

  const rejectFile = (
    file: File,
    source: MarkdownEditorAssetTransferKind,
    code: MarkdownEditorAssetUploadErrorCode,
    message: string,
  ): MarkdownEditorAssetUploadSnapshot => {
    const id = `asset-${nextUploadId++}`;
    const snapshot = createRejectedSnapshot(id, file, source, makeError(code, message));
    emit("rejected", snapshot);
    return snapshot;
  };

  const enqueueFiles = (
    view: EditorView,
    files: readonly File[],
    source: MarkdownEditorAssetTransferKind,
    from: number,
    to: number,
  ): { accepted: boolean; snapshots: readonly MarkdownEditorAssetUploadSnapshot[] } => {
    if (!uploadOptions || files.length === 0) {
      return { accepted: false, snapshots: Object.freeze([]) };
    }

    if (!isActive() || !view.editable || view.composing) {
      const snapshots = files.map((file) =>
        rejectFile(file, source, "insertion-blocked", "Files cannot be uploaded in the editor's current state."));
      return { accepted: false, snapshots: Object.freeze(snapshots) };
    }

    if (files.length > uploadOptions.maxFiles) {
      const snapshots = files.map((file) => rejectFile(
        file,
        source,
        "too-many-files",
        `A transfer may contain at most ${uploadOptions.maxFiles} files.`,
      ));
      return { accepted: false, snapshots: Object.freeze(snapshots) };
    }

    const validEntries: Array<{ file: File; slotIndex: number }> = [];
    const results: Array<MarkdownEditorAssetUploadSnapshot | undefined> = new Array(files.length);

    for (let slotIndex = 0; slotIndex < files.length; slotIndex += 1) {
      const file = files[slotIndex];
      if (!assetMimeTypeIsAllowed(file.type, uploadOptions.allowedMimeTypes)) {
        results[slotIndex] = rejectFile(
          file,
          source,
          "unsupported-file-type",
          `${file.type || "The empty MIME type"} is not accepted for asset upload.`,
        );
      } else if (file.size > uploadOptions.maxFileBytes) {
        results[slotIndex] = rejectFile(
          file,
          source,
          "file-too-large",
          `Asset files may contain at most ${uploadOptions.maxFileBytes} bytes.`,
        );
      } else {
        validEntries.push({ file, slotIndex });
      }
    }

    if (validEntries.length === 0) {
      return { accepted: false, snapshots: Object.freeze(results as MarkdownEditorAssetUploadSnapshot[]) };
    }

    const batchId = `asset-batch-${nextBatchId++}`;
    const anchors: UploadAnchor[] = validEntries.map(({ file, slotIndex }, index) => {
      const id = `asset-${nextUploadId++}`;
      const task: UploadTask = {
        attempt: 0,
        batchId,
        controller: null,
        error: undefined,
        file,
        id,
        index,
        previewUrl: undefined,
        progress: null,
        result: null,
        source,
        status: "uploading",
        transitioning: false,
        widgetDom: null,
      };
      tasks.set(id, task);
      results[slotIndex] = snapshotTask(task);
      return Object.freeze({ batchId, from, id, index, to });
    });

    if (!dispatchMeta({ anchors, type: "add" })) {
      for (const anchor of anchors) {
        const task = tasks.get(anchor.id);
        if (task) {
          failTask(task, "insertion-blocked", "The editor could not retain an insertion anchor for this upload.");
          const entry = validEntries[anchor.index];
          if (entry) {
            results[entry.slotIndex] = snapshotTask(task);
          }
        }
      }
      return { accepted: false, snapshots: Object.freeze(results as MarkdownEditorAssetUploadSnapshot[]) };
    }

    for (const anchor of anchors) {
      const task = tasks.get(anchor.id);
      if (task) {
        startAttempt(task, "started");
      }
    }
    return { accepted: true, snapshots: Object.freeze(results as MarkdownEditorAssetUploadSnapshot[]) };
  };

  const handleTransfer = (
    view: EditorView,
    event: ClipboardEvent | DragEvent,
    source: MarkdownEditorAssetTransferKind,
  ) => {
    setDraggingFiles(view, false);
    const transfer = getTransferData(event);
    if (!hasTransferredFiles(transfer)) {
      return false;
    }

    event.preventDefault();
    setDropEffect(event, "none");

    if (!uploadOptions) {
      return true;
    }

    const files = getTransferredFiles(transfer);
    if (files.length === 0) {
      return true;
    }

    let from = view.state.selection.from;
    let to = view.state.selection.to;

    if (source === "drop") {
      try {
        const drop = view.posAtCoords({
          left: (event as DragEvent).clientX,
          top: (event as DragEvent).clientY,
        });
        from = to = drop?.pos ?? from;
      } catch {
        to = from;
      }
    }

    const { accepted } = enqueueFiles(view, files, source, from, to);
    if (accepted) {
      setDropEffect(event, "copy");
    }
    return true;
  };

  const buildUploadDecorations = (state: Parameters<NonNullable<Plugin["props"]["decorations"]>>[0]) => {
    const anchors = uploadAnchorKey.getState(state);
    if (!anchors || anchors.size === 0) {
      return DecorationSet.empty;
    }

    const widgets: Decoration[] = [];
    for (const anchor of anchors.values()) {
      const task = tasks.get(anchor.id);
      if (!task) {
        continue;
      }
      const status = task.status === "failed" ? "failed" : "uploading";
      const fileName = task.file.name.trim() || messages.uploadedFileLabel;
      const progress = status === "uploading" ? task.progress : null;
      const labelText = status === "failed"
        ? messages.assetUploadFailedLabel(Object.freeze({ fileName, progress: null }))
        : messages.assetUploadingLabel(Object.freeze({ fileName, progress }));
      const previewUrl = ensureTaskPreviewUrl(task);
      const resolvedAnchor = state.doc.resolve(anchor.to);
      const isStandaloneImage = Boolean(
        previewUrl && resolvedAnchor.parent.type.name === "paragraph" && resolvedAnchor.parent.content.size === 0,
      );
      const causeMessage = status === "failed" && task.error?.cause instanceof Error && task.error.cause.message.trim()
        ? task.error.cause.message.trim()
        : null;
      const key = previewUrl
        ? `${task.id}:image:${status}:${isStandaloneImage ? "block" : "inline"}:${causeMessage ?? ""}`
        : `${task.id}:${status}:${progress ?? ""}:${labelText}`;

      widgets.push(
        Decoration.widget(
          anchor.to,
          (editorView) => {
            const doc = editorView.dom.ownerDocument;
            const chip = doc.createElement("span");
            chip.className = "mdw-upload-placeholder";
            chip.contentEditable = "false";
            chip.dataset.mdwUploadId = task.id;
            chip.dataset.mdwUploadStatus = status;
            chip.setAttribute("role", "status");

            if (previewUrl) {
              chip.dataset.mdwUploadKind = "image";
              if (isStandaloneImage) {
                chip.dataset.mdwUploadStandalone = "true";
              }

              const preview = doc.createElement("img");
              preview.className = "mdw-upload-preview";
              preview.src = previewUrl;
              preview.alt = "";
              preview.draggable = false;

              const overlay = doc.createElement("span");
              overlay.className = "mdw-upload-overlay";

              const statusRow = doc.createElement("span");
              statusRow.className = "mdw-upload-status-row";

              if (status === "uploading") {
                const spinner = doc.createElement("span");
                spinner.className = "mdw-upload-spinner";
                spinner.setAttribute("aria-hidden", "true");
                statusRow.append(spinner);
              } else {
                const icon = doc.createElement("span");
                icon.className = "mdw-upload-error-icon";
                icon.textContent = "⚠️";
                icon.setAttribute("aria-hidden", "true");
                statusRow.append(icon);
              }

              const label = doc.createElement("span");
              label.className = "mdw-upload-label";
              label.textContent = labelText;
              statusRow.append(label);
              overlay.append(statusRow);

              let progressBar: HTMLSpanElement | null = null;
              let progressFill: HTMLSpanElement | null = null;
              if (status === "uploading") {
                progressBar = doc.createElement("span");
                progressBar.className = "mdw-upload-progress";
                progressBar.setAttribute("role", "progressbar");
                progressBar.setAttribute("aria-valuemin", "0");
                progressBar.setAttribute("aria-valuemax", "100");
                progressFill = doc.createElement("span");
                progressFill.className = "mdw-upload-progress-fill";
                if (progress === null) {
                  progressBar.hidden = true;
                } else {
                  const percent = Math.round(progress * 100);
                  progressBar.setAttribute("aria-valuenow", String(percent));
                  progressFill.style.width = `${percent}%`;
                }
                progressBar.append(progressFill);
                overlay.append(progressBar);
              } else {
                if (causeMessage) {
                  const detail = doc.createElement("span");
                  detail.className = "mdw-upload-detail";
                  detail.textContent = causeMessage;
                  overlay.append(detail);
                }
                const actionsRow = doc.createElement("span");
                actionsRow.className = "mdw-upload-actions";

                const retryBtn = doc.createElement("button");
                retryBtn.type = "button";
                retryBtn.className = "mdw-upload-action";
                retryBtn.textContent = "Retry";
                retryBtn.addEventListener("mousedown", (event) => event.preventDefault());
                retryBtn.addEventListener("click", () => { api.retry(task.id); });

                const dismissBtn = doc.createElement("button");
                dismissBtn.type = "button";
                dismissBtn.className = "mdw-upload-action";
                dismissBtn.textContent = "Dismiss";
                dismissBtn.addEventListener("mousedown", (event) => event.preventDefault());
                dismissBtn.addEventListener("click", () => { api.cancel(task.id); });

                actionsRow.append(retryBtn, dismissBtn);
                overlay.append(actionsRow);
              }

              task.widgetDom = { labelEl: label, progressBar, progressFill };
              chip.append(preview, overlay);
              return chip;
            }

            if (status === "uploading") {
              const spinner = doc.createElement("span");
              spinner.className = "mdw-upload-spinner";
              spinner.setAttribute("aria-hidden", "true");
              chip.append(spinner);
            } else {
              const icon = doc.createElement("span");
              icon.className = "mdw-upload-error-icon";
              icon.textContent = "⚠️";
              icon.setAttribute("aria-hidden", "true");
              chip.append(icon);
            }

            const label = doc.createElement("span");
            label.className = "mdw-upload-label";
            label.textContent = labelText;
            task.widgetDom = { labelEl: label, progressBar: null, progressFill: null };
            chip.append(label);
            return chip;
          },
          { ignoreSelection: true, key, side: 1 },
        ),
      );
    }

    return widgets.length > 0 ? DecorationSet.create(state.doc, widgets) : DecorationSet.empty;
  };

  const plugin = new Plugin({
    key: uploadAnchorKey,
    state: createUploadAnchorStateSpec(),
    view(editorView) {
      return {
        destroy() {
          setDraggingFiles(editorView, false);
        },
      };
    },
    props: {
      decorations(state) {
        return buildUploadDecorations(state);
      },
      handleDOMEvents: {
        dragover(view, event) {
          if (!hasTransferredFiles(getTransferData(event))) {
            return false;
          }

          event.preventDefault();
          const canAccept = Boolean(uploadOptions && view.editable && !view.composing && isActive());
          setDraggingFiles(view, canAccept);
          setDropEffect(event, canAccept ? "copy" : "none");
          return true;
        },
        dragleave(view, event) {
          const related = (event as DragEvent).relatedTarget;
          if (!related || !(related instanceof ownerWindow.Node) || !view.dom.contains(related)) {
            setDraggingFiles(view, false);
          }
          return false;
        },
        drop(view, event) {
          return handleTransfer(view, event, "drop");
        },
        paste(view, event) {
          return handleTransfer(view, event, "paste");
        },
      },
    },
  });

  const api: MarkdownEditorAssets = {
    cancel(id) {
      assertActive("cancel an asset upload");
      if (typeof id !== "string") {
        throw new TypeError("Asset upload IDs must be strings.");
      }
      return cancelInternal(id, true, true);
    },
    getUploads() {
      assertActive("read asset uploads");
      return Object.freeze([...tasks.values()].map((task) => snapshotTask(task)));
    },
    retry(id) {
      assertActive("retry an asset upload");
      if (typeof id !== "string") {
        throw new TypeError("Asset upload IDs must be strings.");
      }

      const task = tasks.get(id);
      const view = getView();
      if (
        !task
        || task.status !== "failed"
        || task.transitioning
        || !view
        || view.isDestroyed
        || !view.editable
        || view.composing
        || !getAnchor(id)
      ) {
        return false;
      }

      return startAttempt(task, "retried");
    },
    upload(files) {
      assertActive("upload assets");
      const normalizedFiles = normalizeInputFiles(files, ownerWindow);
      const view = getView();
      if (!uploadOptions || !view || view.isDestroyed || normalizedFiles.length === 0) {
        return Object.freeze([]);
      }
      const { from, to } = view.state.selection;
      return enqueueFiles(view, normalizedFiles, "upload", from, to).snapshots;
    },
  };

  return Object.freeze({
    api: Object.freeze(api),
    cancelAll({ dispatch = true, emit: shouldEmit = true } = {}) {
      for (const id of [...tasks.keys()]) {
        cancelInternal(id, shouldEmit, dispatch, false, true);
      }
      previewHandoff?.dispose();
    },
    plugin,
  });
}
