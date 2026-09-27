import { InvalidTransitionError } from '@rootslocker/shared';

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = 'You do not have permission to perform this action') =>
  new AppError(403, 'FORBIDDEN', message);
/** Also used when a resource exists but belongs to someone else — never reveal existence. */
export const notFound = (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof InvalidTransitionError) return new AppError(409, 'INVALID_TRANSITION', err.message);
  if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
    return conflict('The record was modified by someone else. Please reload and try again.');
  }
  if (err instanceof Error && err.name === 'VersionConflictError') {
    return conflict('The record was modified by someone else. Please reload and try again.');
  }
  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again later.');
}
