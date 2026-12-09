import json
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import UUID

import settings


class DevelopmentOrganizationError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def create_development_organization(
    account_id: str,
    name: str,
    slug: str,
) -> str:
    """Create the single internal development organization for a platform admin."""
    base_url = settings.SUPABASE_URL.rstrip("/")
    secret_key = settings.SUPABASE_SECRET_KEY

    if not base_url or not secret_key:
        raise DevelopmentOrganizationError(
            503,
            "O provisionamento interno não está configurado no backend.",
        )

    try:
        safe_account_id = str(UUID(str(account_id)))
    except (ValueError, TypeError, AttributeError) as error:
        raise DevelopmentOrganizationError(
            400,
            "Conta administrativa inválida.",
        ) from error

    payload = json.dumps(
        {
            "p_account_id": safe_account_id,
            "p_name": name,
            "p_slug": slug,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")

    headers = {
        "apikey": secret_key,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }

    # A sb_secret_* key is an API key, not a JWT. Legacy service_role keys
    # remain supported as bearer tokens for backward compatibility.
    if not secret_key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {secret_key}"

    request = Request(
        f"{base_url}/rest/v1/rpc/create_kael_free_development_organization_for_admin",
        data=payload,
        headers=headers,
        method="POST",
    )

    try:
        with urlopen(request, timeout=12) as response:
            raw = response.read(4097)

        if len(raw) > 4096:
            raise DevelopmentOrganizationError(
                502,
                "O banco retornou uma resposta fora do limite esperado.",
            )

        result = json.loads(raw.decode("utf-8"))
        return str(UUID(str(result)))

    except HTTPError as error:
        try:
            error_body = error.read(8193)
            data = json.loads(error_body.decode("utf-8")) if error_body else {}
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            data = {}

        message = str(data.get("message", "")) if isinstance(data, dict) else ""
        code = str(data.get("code", "")) if isinstance(data, dict) else ""

        if "KAEL_DEVELOPMENT_ORGANIZATION_ALREADY_EXISTS" in message:
            raise DevelopmentOrganizationError(
                409,
                "Este administrador já possui uma organização de desenvolvimento.",
            ) from error

        if code == "23505" or error.code == 409:
            raise DevelopmentOrganizationError(
                409,
                "O identificador da organização já está em uso.",
            ) from error

        if code == "42501" or error.code in (401, 403):
            raise DevelopmentOrganizationError(
                403,
                "A operação não foi autorizada.",
            ) from error

        if code == "22023":
            raise DevelopmentOrganizationError(
                400,
                "Os dados informados para a organização são inválidos.",
            ) from error

        raise DevelopmentOrganizationError(
            502,
            "Não foi possível criar a organização de desenvolvimento.",
        ) from error

    except DevelopmentOrganizationError:
        raise

    except (URLError, TimeoutError, OSError):
        raise DevelopmentOrganizationError(
            503,
            "O banco de dados está temporariamente indisponível.",
        )

    except (UnicodeDecodeError, json.JSONDecodeError, ValueError, TypeError):
        raise DevelopmentOrganizationError(
            502,
            "O banco retornou uma resposta inválida.",
        )
