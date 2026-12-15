export type MarkdownEditorResourceKind = "image" | "link";
export type MarkdownEditorResourcePurpose = "load" | "open";
export type MarkdownEditorImageLoadState = "error" | "loaded" | "loading";

export type MarkdownEditorUrlPolicy = {
  allowCredentials?: boolean;
  allowedDataMimeTypes?: readonly string[];
  allowedProtocols?: readonly string[];
  allowRelative?: boolean;
  maxDataUrlBytes?: number;
  maxDataUrlCharacters?: number;
};

export type MarkdownEditorLinkTarget = "_blank" | "_self" | "_parent" | "_top";

export type MarkdownEditorLinkPolicy = MarkdownEditorUrlPolicy & {
  /**
   * Optional HTML `rel` attribute applied to rendered navigable links.
   * Defaults to `"noopener noreferrer"` when `target` is `"_blank"` and `rel` is omitted;
   * pass `null` to omit `rel` explicitly.
   */
  rel?: string | null;
  /**
   * Optional HTML `target` attribute applied to rendered navigable links (skipped for
   * fragment-only `#...`, `mailto:`, and `tel:` links and for policy-denied links).
   */
  target?: MarkdownEditorLinkTarget | null;
};

export type MarkdownEditorImagePolicy = MarkdownEditorUrlPolicy & {
  crossOrigin?: "anonymous" | "use-credentials" | null;
  referrerPolicy?: ReferrerPolicy;
};

export type MarkdownEditorResolveUrlRequest = Readonly<{
  kind: MarkdownEditorResourceKind;
  purpose: MarkdownEditorResourcePurpose;
  url: string;
}>;

export type MarkdownEditorOpenUrlRequest = Readonly<{
  event: MouseEvent;
  kind: MarkdownEditorResourceKind;
  storedUrl: string;
  url: string;
}>;

export type MarkdownEditorResourceClickRequest = Readonly<{
  /** Whether the editor is currently editable (`false` in read-only mode). */
  editable: boolean;
  /** The underlying DOM click event. */
  event: MouseEvent;
  /** Whether the clicked resource is an image or a link. */
  kind: MarkdownEditorResourceKind;
  /** Visible link text (`kind === "link"`) or image alt text (`kind === "image"`), when non-empty. */
  label: string | null;
  /** Image load state when `kind === "image"`, otherwise `null`. */
  loadState: MarkdownEditorImageLoadState | null;
  /** Raw Markdown URL after Markora URL policy sanitization. */
  storedUrl: string;
  /** Optional title attribute from the image or link, when non-empty. */
  title: string | null;
  /** Resolved open URL (via `resolveUrl` with purpose `"open"`). */
  url: string;
}>;

export type MarkdownEditorImageLoadRequest = Readonly<{
  signal: AbortSignal;
  storedUrl: string;
  url: string;
}>;

export type MarkdownEditorImageLoadResult = Readonly<{
  cleanup?: () => void;
  crossOrigin?: "anonymous" | "use-credentials" | null;
  referrerPolicy?: ReferrerPolicy;
  src: Blob | string;
}>;

export type MarkdownEditorAssetTransferKind = "drop" | "paste" | "upload";
export type MarkdownEditorAssetInsertionKind = "image" | "link";

export type MarkdownEditorAssetUploadResult =
  | Readonly<{
      alt?: string | null;
      kind: "image";
      title?: string | null;
      url: string;
    }>
  | Readonly<{
      kind: "link";
      label?: string | null;
      title?: string | null;
      url: string;
    }>;

export type MarkdownEditorAssetUploadRequest = Readonly<{
  file: File;
  id: string;
  reportProgress: (progress: number) => void;
  signal: AbortSignal;
  source: MarkdownEditorAssetTransferKind;
}>;

export type MarkdownEditorAssetUploadOptions = {
  allowedMimeTypes?: readonly string[];
  maxFileBytes?: number;
  maxFiles?: number;
  upload: (
    request: MarkdownEditorAssetUploadRequest,
  ) => MarkdownEditorAssetUploadResult | PromiseLike<MarkdownEditorAssetUploadResult>;
};

export type MarkdownEditorResourceOptions = {
  assets?: MarkdownEditorAssetUploadOptions;
  images?: MarkdownEditorImagePolicy;
  links?: MarkdownEditorLinkPolicy;
  loadImage?: (
    request: MarkdownEditorImageLoadRequest,
  ) => MarkdownEditorImageLoadResult | null | PromiseLike<MarkdownEditorImageLoadResult | null>;
  /**
   * Optional click interceptor for images and links (fires on primary clicks in both editable and
   * read-only modes before default handling). Return `true` to consume the click and prevent
   * Markora's default behavior; return `false` or `undefined` to fall through.
   */
  onClick?: (request: MarkdownEditorResourceClickRequest) => boolean | void;
  openUrl?: (request: MarkdownEditorOpenUrlRequest) => void;
  resolveUrl?: (request: MarkdownEditorResolveUrlRequest) => string | null;
};

export type MarkdownEditorAssetUploadErrorCode =
  | "file-too-large"
  | "insertion-blocked"
  | "invalid-result"
  | "too-many-files"
  | "unsupported-file-type"
  | "upload-failed";

export type MarkdownEditorAssetUploadError = Readonly<{
  cause?: unknown;
  code: MarkdownEditorAssetUploadErrorCode;
  message: string;
}>;

export type MarkdownEditorAssetFileSnapshot = Readonly<{
  lastModified: number;
  name: string;
  size: number;
  type: string;
}>;

export type MarkdownEditorAssetUploadStatus =
  | "cancelled"
  | "completed"
  | "failed"
  | "rejected"
  | "uploading";

export type MarkdownEditorAssetUploadSnapshot = Readonly<{
  error?: MarkdownEditorAssetUploadError;
  file: MarkdownEditorAssetFileSnapshot;
  id: string;
  progress: number | null;
  source: MarkdownEditorAssetTransferKind;
  status: MarkdownEditorAssetUploadStatus;
}>;

export type MarkdownEditorAssetEventReason =
  | "cancelled"
  | "completed"
  | "failed"
  | "progress"
  | "rejected"
  | "retried"
  | "started";

export type MarkdownEditorAssets = {
  cancel: (id: string) => boolean;
  getUploads: () => readonly MarkdownEditorAssetUploadSnapshot[];
  retry: (id: string) => boolean;
  /** Starts uploading host-selected files (e.g. from a file picker) at the current selection. */
  upload: (files: Iterable<File> | ArrayLike<File>) => readonly MarkdownEditorAssetUploadSnapshot[];
};

export type MarkdownEditorResourceErrorPhase = "cleanup" | "load" | "open" | "resolve";
