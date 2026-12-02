# ADR-0004: JWT access tokens + rotating refresh tokens
**Status:** Accepted
**Decision:** user-service issues HS256 JWTs (15 min, `iss`/`aud` checked, algorithm pinned) verified locally by every service (zero-trust: the gateway is not the only check). Refresh tokens are random 384-bit values stored hashed, single-use (rotation), max 5 per user, revoked on logout/block.
**Upgrade path:** RS256 + JWKS endpoint so services hold only public keys; httpOnly SameSite cookies for the browser refresh token.
