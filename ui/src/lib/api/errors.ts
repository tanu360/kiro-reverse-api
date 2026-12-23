export class ApiError extends Error {
  readonly status: number;
  readonly serverMessage: string;
  readonly body: unknown;
  readonly retryAfter: number | null;
  readonly index: number | null;

  constructor(init: {
    status: number;
    serverMessage: string;
    body?: unknown;
    retryAfter?: number | null;
    index?: number | null;
  }) {
    super(init.serverMessage);
    this.name = "ApiError";
    this.status = init.status;
    this.serverMessage = init.serverMessage;
    this.body = init.body ?? null;
    this.retryAfter = init.retryAfter ?? null;
    this.index = init.index ?? null;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}
