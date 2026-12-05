import type { RequestHandler } from 'express';
import { ZodError, type ZodTypeAny } from 'zod';
import { AppError } from '../errors/AppError';

interface RequestSchemas {
  body?: ZodTypeAny;
  params?: ZodTypeAny;
  query?: ZodTypeAny;
}

/**
 * Validates and *replaces* the request parts with the parsed result, so
 * handlers only ever see trimmed, normalised, type-safe data.
 */
export function validate(schemas: RequestSchemas): RequestHandler {
  return (req, _res, next) => {
    try {
      if (schemas.body) req.body = schemas.body.parse(req.body);
      if (schemas.params) req.params = schemas.params.parse(req.params);
      if (schemas.query) req.query = schemas.query.parse(req.query) as unknown as typeof req.query;
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        next(
          new AppError(
            422,
            'VALIDATION_ERROR',
            'Request validation failed',
            error.issues.map((issue) => ({
              field: issue.path.join('.') || 'body',
              message: issue.message,
            })),
          ),
        );
        return;
      }
      next(error);
    }
  };
}
