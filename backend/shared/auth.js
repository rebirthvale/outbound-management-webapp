// JWT verification and role check. Used by the API Gateway first, and again by
// every service, because the token travels with each request.
const jwt = require('jsonwebtoken');
const config = require('./config');
const { ApiError } = require('./errors');

function authenticate({ clockTolerance = 0 } = {}) {
  return (req, res, next) => {
    const [scheme, token] = (req.get('Authorization') || '').split(' ');
    if (!/^bearer$/i.test(scheme) || !token) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Missing Authorization: Bearer <JWT> header');
    }
    let claims;
    try {
      claims = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'], clockTolerance });
    } catch {
      throw new ApiError(401, 'UNAUTHORIZED', 'The JWT is invalid or has expired');
    }
    req.user = { id: Number(claims.sub), username: claims.username, role: claims.role };
    next();
  };
}

function authorize(allowedRoles) {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user.role)) {
      throw new ApiError(403, 'FORBIDDEN', `The role "${req.user.role}" is not permitted to perform this action`);
    }
    next();
  };
}

module.exports = { authenticate, authorize };
