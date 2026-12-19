// An error that maps directly to an HTTP response.
class ApiError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Express error handler used by every service. One response format everywhere:
// { code, message, ...details, correlationId }
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') err = new ApiError(400, 'INVALID_JSON', 'The request body is not valid JSON');
  if (err.type === 'entity.too.large') err = new ApiError(413, 'BODY_TOO_LARGE', 'The request body is too large');

  if (!(err instanceof ApiError)) {
    // Unexpected: keep the detail in the server log, never in the response.
    console.error(`[error] ${req.method} ${req.originalUrl} (${req.correlationId || '-'})`, err);
    err = new ApiError(500, 'INTERNAL_ERROR', 'Unexpected server error');
  }
  res.status(err.status).json({
    code: err.code,
    message: err.message,
    ...err.details,
    ...(req.correlationId && { correlationId: req.correlationId }),
  });
}

module.exports = { ApiError, errorHandler };
