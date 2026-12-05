/**
 * An error that is safe to show to an API client.
 *
 * Anything thrown that is not an AppError is treated as a bug: the central
 * error handler logs it and answers with a generic 500, so internals never leak.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    // Keep instanceof working after TypeScript downlevels the class.
    Object.setPrototypeOf(this, AppError.prototype);
  }

  static badRequest(code: string, message: string, details?: unknown): AppError {
    return new AppError(400, code, message, details);
  }

  static unauthorized(code: string, message: string, details?: unknown): AppError {
    return new AppError(401, code, message, details);
  }

  static forbidden(code: string, message: string, details?: unknown): AppError {
    return new AppError(403, code, message, details);
  }

  static notFound(code: string, message: string, details?: unknown): AppError {
    return new AppError(404, code, message, details);
  }

  static conflict(code: string, message: string, details?: unknown): AppError {
    return new AppError(409, code, message, details);
  }

  static tooManyRequests(code: string, message: string, details?: unknown): AppError {
    return new AppError(429, code, message, details);
  }
}
