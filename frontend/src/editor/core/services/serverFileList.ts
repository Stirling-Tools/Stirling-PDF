import apiClient from "@editor/services/apiClient";

export interface StoredFileResponse {
  id: number;
  fileName: string;
  contentType?: string | null;
  sizeBytes: number;
  createdAt?: string | null;
  updatedAt?: string | null;
  owner?: string | null;
  ownedByCurrentUser?: boolean;
  accessRole?: string | null;
  shareLinks?: Array<{ token?: string | null }>;
  sharedUsers?: Array<{ username?: string | null }>;
  sharedWithUsers?: string[];
  filePurpose?: string | null;
  folderId?: string | null;
}

export interface AccessedShareLinkResponse {
  shareToken?: string | null;
  fileId?: number | null;
  fileName?: string | null;
  owner?: string | null;
  ownedByCurrentUser?: boolean;
  createdAt?: string | null;
  lastAccessedAt?: string | null;
}

/** Only readers starting together, as on page load, share a request. */
const SHARE_WINDOW_MS = 250;

const reads = new Map<
  string,
  { startedAt: number; list: Promise<unknown[]> }
>();

function readList<T>(url: string): Promise<T[]> {
  const current = reads.get(url);
  if (current && Date.now() - current.startedAt < SHARE_WINDOW_MS) {
    return current.list as Promise<T[]>;
  }
  const read = {
    startedAt: Date.now(),
    list: apiClient
      .get<T[]>(url, { suppressErrorToast: true, skipAuthRedirect: true })
      .then(({ data }) => (Array.isArray(data) ? data : []))
      .finally(() => {
        if (reads.get(url) === read) reads.delete(url);
      }),
  };
  reads.set(url, read);
  return read.list;
}

export function fetchServerFiles(): Promise<StoredFileResponse[]> {
  return readList("/api/v1/storage/files");
}

export function fetchAccessedShareLinks(): Promise<
  AccessedShareLinkResponse[]
> {
  return readList("/api/v1/storage/share-links/accessed");
}

/** Call after changing server files, even if it failed: the next read must not join an older one. */
export function serverFilesChanged(): void {
  reads.clear();
}
