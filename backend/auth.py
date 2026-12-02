import json
from uuid import UUID
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

import settings

bearer = HTTPBearer(auto_error=False)

def require_authenticated_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> dict:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=401,
            detail="Autenticação necessária.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = credentials.credentials

    if not token or len(token) > 8192 or token.count(".") != 2:
        raise HTTPException(status_code=401, detail="Token inválido.")

    if not settings.SUPABASE_URL or not settings.SUPABASE_PUBLISHABLE_KEY:
        raise HTTPException(
            status_code=503,
            detail="Autenticação indisponível.",
        )

    auth_url = settings.SUPABASE_URL.rstrip("/") + "/auth/v1/user"

    request = Request(
        auth_url,
        headers={
            "apikey": settings.SUPABASE_PUBLISHABLE_KEY,
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
        },
        method="GET",
    )

    try:
        with urlopen(request, timeout=8) as response:
            raw = response.read(65537)

        if len(raw) > 65536:
            raise HTTPException(
                status_code=503,
                detail="Resposta de autenticação inválida.",
            )

        user = json.loads(raw.decode("utf-8"))

    except HTTPError as exc:
        if exc.code in (400, 401, 403):
            raise HTTPException(
                status_code=401,
                detail="Sessão inválida ou expirada.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        raise HTTPException(
            status_code=503,
            detail="Serviço de autenticação indisponível.",
        )

    except HTTPException:
        raise

    except (URLError, TimeoutError, OSError, ValueError):
        raise HTTPException(
            status_code=503,
            detail="Não foi possível validar a sessão.",
        )

    if not isinstance(user, dict):
        raise HTTPException(status_code=401, detail="Sessão inválida.")

    try:
        user_id = UUID(str(user.get("id")))
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(status_code=401, detail="Sessão inválida.")

    if user.get("is_anonymous") is True:
        raise HTTPException(
            status_code=403,
            detail="Conta anônima não permitida.",
        )

    return {
        "id": str(user_id),
        "email": user.get("email"),
    }
