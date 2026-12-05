import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import mongoose from 'mongoose';
import { AppError } from '../errors/AppError';
import { logger } from '../utils/logger';
import { env } from '../../config/env';

interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/** Anything that did not match a route. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(AppError.notFound('NOT_FOUND', `Route ${req.method} ${req.originalUrl} does not exist`));
};

function isBodyParserError(error: unknown): error is SyntaxError & { body: unknown } {
  return error instanceof SyntaxError && 'body' in error;
}

function isMongoDuplicateKeyError(error: unknown): error is { code: number; keyValue?: Record<string, unknown> } {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 11000;
}

/**
 * The single place where errors become HTTP responses.
 *
 * Rules:
 *  - AppError: trusted, exposed as-is (its message was written for clients).
 *  - Validation / cast / duplicate-key / JSON errors: translated to 4xx.
 *  - Anything else: logged with its stack, answered with a generic 500 so no
 *    internal detail (query, path, stack) ever reaches a client.
 */
export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const respond = (statusCode: number, body: ErrorResponseBody): void => {
    res.status(statusCode).json(body);
  };

  if (error instanceof AppError) {
    respond(error.statusCode, {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    });
    return;
  }

  if (error instanceof ZodError) {
    respond(422, {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: error.issues.map((issue) => ({
          field: issue.path.join('.') || 'body',
          message: issue.message,
        })),
      },
    });
    return;
  }

  if (isBodyParserError(error)) {
    respond(400, { error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
    return;
  }

  if (error instanceof mongoose.Error.ValidationError) {
    respond(422, {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: Object.values(error.errors).map((issue) => ({
          field: issue.path,
          message: issue.message,
        })),
      },
    });
    return;
  }

  if (error instanceof mongoose.Error.CastError) {
    respond(400, { error: { code: 'INVALID_IDENTIFIER', message: 'Malformed identifier' } });
    return;
  }

  if (isMongoDuplicateKeyError(error)) {
    respond(409, { error: { code: 'DUPLICATE_KEY', message: 'That value is already in use' } });
    return;
  }

  logger.error('Unhandled error', env.isProduction ? { message: (error as Error)?.message } : error);
  respond(500, { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
};
