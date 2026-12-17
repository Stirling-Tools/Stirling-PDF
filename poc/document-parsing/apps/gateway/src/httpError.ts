export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

export function errorBody(err: unknown): { status: number; body: { error: string; detail?: string } } {
  if (err instanceof HttpError) return { status: err.status, body: { error: err.message, detail: err.detail } };
  const e = err as { statusCode?: number; code?: string; message?: string };
  if (e?.code === "FST_REQ_FILE_TOO_LARGE" || e?.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
    return { status: 413, body: { error: "That PDF is over the upload limit" } };
  }
  const status = e?.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500;
  return { status, body: { error: e?.message ?? "Unexpected error" } };
}
