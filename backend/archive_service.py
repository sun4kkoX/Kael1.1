import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import PurePosixPath
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from uuid import UUID, uuid4

import settings

BUCKET_NAME = "kael-documents"
MAX_FILE_SIZE = 10 * 1024 * 1024
MAX_ANALYSIS_JSON_SIZE = 3 * 1024 * 1024
PAGE_SIZE = 500
DELETE_BATCH_SIZE = 1000
ANALYSIS_ENGINE_VERSION = "deterministic-v2"

CSV_MIME_TYPE = "text/csv"
XLS_MIME_TYPE = "application/vnd.ms-excel"
XLSX_MIME_TYPE = (
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
)
XLSM_MIME_TYPE = "application/vnd.ms-excel.sheet.macroEnabled.12"


class ArchiveError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _require_supabase_config() -> tuple[str, str]:
    base_url = settings.SUPABASE_URL.rstrip("/")
    api_key = settings.SUPABASE_PUBLISHABLE_KEY

    if not base_url or not api_key:
        raise ArchiveError(
            503,
            "O serviço de armazenamento da KAEL não está configurado.",
        )

    return base_url, api_key


def _request(
    method: str,
    url: str,
    access_token: str | None,
    *,
    body: bytes | None = None,
    content_type: str | None = None,
    extra_headers: dict[str, str] | None = None,
    allow_not_found: bool = False,
    api_key_override: str | None = None,
    include_headers: bool = False,
):
    base_url, default_api_key = _require_supabase_config()
    api_key = api_key_override or default_api_key

    if access_token is not None and (
        not access_token or len(access_token) > 8192
    ):
        raise ArchiveError(401, "Sessão inválida ou expirada.")

    headers = {
        "apikey": api_key,
        "Accept": "application/json",
    }

    # API keys identify the project component and belong in apikey.
    # Only an actual Supabase Auth JWT belongs in Authorization: Bearer.
    if access_token is not None:
        headers["Authorization"] = f"Bearer {access_token}"

    if content_type:
        headers["Content-Type"] = content_type

    if extra_headers:
        headers.update(extra_headers)

    request = Request(
        url,
        data=body,
        headers=headers,
        method=method,
    )

    try:
        with urlopen(request, timeout=20) as response:
            response_headers = dict(response.headers.items())
            raw = response.read(4 * 1024 * 1024 + 1)

        if len(raw) > 4 * 1024 * 1024:
            raise ArchiveError(
                502,
                "A resposta do armazenamento ultrapassou o limite permitido.",
            )

        if not raw:
            return (None, response_headers) if include_headers else None

        try:
            result = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            result = None

        return (result, response_headers) if include_headers else result

    except HTTPError as error:
        if error.code == 404 and allow_not_found:
            return None

        if error.code in (401, 403):
            raise ArchiveError(
                403,
                "A operação não foi autorizada pela organização.",
            ) from error

        if error.code == 409:
            raise ArchiveError(
                409,
                "O documento já existe ou está sendo processado.",
            ) from error

        if error.code == 413:
            raise ArchiveError(
                413,
                "O arquivo ultrapassa o limite de armazenamento.",
            ) from error

        if error.code in (400, 404, 415, 422):
            raise ArchiveError(
                400,
                "Os dados do documento foram rejeitados pelo armazenamento.",
            ) from error

        raise ArchiveError(
            502,
            "Não foi possível concluir a operação no Supabase.",
        ) from error

    except (URLError, TimeoutError, OSError):
        raise ArchiveError(
            503,
            "O armazenamento da KAEL está temporariamente indisponível.",
        )


def _rest_url(table: str, params: list[tuple[str, str]]) -> str:
    base_url, _ = _require_supabase_config()
    query = urlencode(params)
    return f"{base_url}/rest/v1/{table}?{query}"


def _rest_rows(
    method: str,
    table: str,
    params: list[tuple[str, str]],
    access_token: str,
    *,
    payload: dict | list | None = None,
    prefer: str | None = None,
    service_role: bool = False,
):
    body = None
    headers: dict[str, str] = {}
    request_token = access_token
    api_key_override = None

    if service_role:
        service_key = settings.SUPABASE_SECRET_KEY
        if not service_key:
            raise ArchiveError(
                503,
                "A chave privada do backend não está configurada para gravar o arquivo com segurança.",
            )

        api_key_override = service_key

        # New sb_secret_* keys are API keys, not JWTs. They must be sent
        # only in apikey; the gateway maps them to service_role. Keep the
        # Authorization bearer path only for the legacy JWT service_role key.
        request_token = (
            None if service_key.startswith("sb_secret_") else service_key
        )

    if payload is not None:
        body = json.dumps(
            payload,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
        headers["Content-Type"] = "application/json"

    if prefer:
        headers["Prefer"] = prefer

    result = _request(
        method,
        _rest_url(table, params),
        request_token,
        body=body,
        extra_headers=headers,
        api_key_override=api_key_override,
    )

    if result is None:
        return []

    if not isinstance(result, list):
        raise ArchiveError(
            502,
            "O banco retornou um formato inesperado.",
        )

    return result


def _rest_count(
    table: str,
    params: list[tuple[str, str]],
    access_token: str,
) -> int:
    result, response_headers = _request(
        "HEAD",
        _rest_url(table, params),
        access_token,
        extra_headers={
            "Prefer": "count=exact",
            "Range": "0-0",
        },
        include_headers=True,
    )
    del result

    content_range = next(
        (
            value
            for key, value in response_headers.items()
            if key.lower() == "content-range"
        ),
        "",
    )
    match = re.fullmatch(r"(?:\d+-\d+|\*)/(\d+|\*)", content_range.strip())
    if not match or match.group(1) == "*":
        raise ArchiveError(
            502,
            "O armazenamento não retornou a contagem exata dos registros.",
        )

    return int(match.group(1))


def _canonical_uuid(value: str, field_name: str) -> str:
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        raise ArchiveError(400, f"{field_name} inválido.")


def resolve_organization(
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
) -> tuple[str, str]:
    safe_user_id = _canonical_uuid(user_id, "Usuário")
    params = [
        ("select", "organization_id,member_role"),
        ("user_id", f"eq.{safe_user_id}"),
        ("status", "eq.active"),
        ("limit", "2"),
    ]

    requested_org = None
    if organization_id:
        requested_org = _canonical_uuid(
            organization_id,
            "Organização",
        )
        params.insert(1, ("organization_id", f"eq.{requested_org}"))

    memberships = _rest_rows(
        "GET",
        "organization_memberships",
        params,
        access_token,
    )

    if not memberships:
        if requested_org:
            raise ArchiveError(
                403,
                "Sua conta não possui acesso ativo a essa organização.",
            )
        raise ArchiveError(
            409,
            "Sua conta ainda não possui uma organização ativa na KAEL.",
        )

    if not requested_org and len(memberships) > 1:
        raise ArchiveError(
            409,
            "Selecione a organização para continuar.",
        )

    membership = memberships[0]
    resolved_org = _canonical_uuid(
        membership.get("organization_id"),
        "Organização",
    )
    role = membership.get("member_role")

    if role not in {"owner", "admin", "manager", "member"}:
        raise ArchiveError(
            403,
            "A associação da conta com a organização é inválida.",
        )

    return resolved_org, role


def _safe_filename(filename: str) -> str:
    normalized = str(filename or "").replace("\\", "/")
    name = PurePosixPath(normalized).name.strip()

    if not name or len(name) > 255 or any(ord(char) < 32 for char in name):
        raise ArchiveError(400, "O nome do arquivo é inválido.")

    return name


def _document_by_hash(
    organization_id: str,
    digest: str,
    access_token: str,
) -> dict | None:
    rows = _rest_rows(
        "GET",
        "kael_documents",
        [
            (
                "select",
                "id,organization_id,uploaded_by,original_filename,file_format,mime_type,size_bytes,sha256,storage_path,status,created_at",
            ),
            ("organization_id", f"eq.{organization_id}"),
            ("sha256", f"eq.{digest}"),
            ("limit", "1"),
        ],
        access_token,
    )

    return rows[0] if rows else None


def _upload_storage_object(
    storage_path: str,
    content: bytes,
    mime_type: str,
    access_token: str,
) -> None:
    base_url, _ = _require_supabase_config()
    encoded_path = quote(storage_path, safe="/")
    url = (
        f"{base_url}/storage/v1/object/"
        f"{BUCKET_NAME}/{encoded_path}"
    )

    _request(
        "POST",
        url,
        access_token,
        body=content,
        content_type=mime_type,
        extra_headers={"x-upsert": "false"},
    )



def _download_storage_object(
    storage_path: str,
    access_token: str,
) -> bytes:
    base_url, api_key = _require_supabase_config()

    if not access_token or len(access_token) > 8192:
        raise ArchiveError(401, "Sessão inválida ou expirada.")

    if (
        not isinstance(storage_path, str)
        or not storage_path
        or storage_path.startswith("/")
        or ".." in PurePosixPath(storage_path).parts
    ):
        raise ArchiveError(400, "O caminho de armazenamento é inválido.")

    encoded_path = quote(storage_path, safe="/")
    url = (
        f"{base_url}/storage/v1/object/"
        f"{BUCKET_NAME}/{encoded_path}"
    )
    request = Request(
        url,
        headers={
            "apikey": api_key,
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/octet-stream",
        },
        method="GET",
    )

    try:
        with urlopen(request, timeout=20) as response:
            content = response.read(MAX_FILE_SIZE + 1)

        if len(content) > MAX_FILE_SIZE:
            raise ArchiveError(
                502,
                "O arquivo original ultrapassou o limite permitido.",
            )
        if not content:
            raise ArchiveError(
                502,
                "O armazenamento retornou um arquivo vazio.",
            )
        return content

    except HTTPError as error:
        if error.code in (401, 403):
            raise ArchiveError(
                403,
                "O acesso ao arquivo não foi autorizado pela organização.",
            ) from error
        raise ArchiveError(
            502,
            "Não foi possível recuperar o arquivo original do armazenamento.",
        ) from error

    except (URLError, TimeoutError, OSError):
        raise ArchiveError(
            503,
            "O armazenamento da KAEL está temporariamente indisponível.",
        )


def remove_storage_objects(
    storage_paths: list[str],
    access_token: str,
) -> int:
    if not storage_paths:
        return 0

    base_url, _ = _require_supabase_config()
    url = f"{base_url}/storage/v1/object/{BUCKET_NAME}"
    removed = 0

    for offset in range(0, len(storage_paths), DELETE_BATCH_SIZE):
        batch = storage_paths[offset:offset + DELETE_BATCH_SIZE]
        if any(
            not isinstance(path, str)
            or not path
            or path.startswith("/")
            or ".." in PurePosixPath(path).parts
            for path in batch
        ):
            raise ArchiveError(400, "O caminho de armazenamento é inválido.")

        body = json.dumps(
            {"prefixes": batch},
            separators=(",", ":"),
        ).encode("utf-8")

        _request(
            "DELETE",
            url,
            access_token,
            body=body,
            content_type="application/json",
            allow_not_found=True,
        )
        removed += len(batch)

    return removed


def save_imported_document(
    filename: str,
    content: bytes,
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
) -> tuple[dict, str, bool]:
    if not content:
        raise ArchiveError(400, "O arquivo está vazio.")

    if len(content) > MAX_FILE_SIZE:
        raise ArchiveError(413, "O arquivo ultrapassa o limite de 10 MB.")

    safe_name = _safe_filename(filename)
    file_format = PurePosixPath(safe_name).suffix.lower().lstrip(".")

    if file_format not in {"csv", "xls", "xlsx", "xlsm"}:
        raise ArchiveError(400, "Formato não suportado. Envie XLS, XLSX, XLSM ou CSV.")

    mime_type = {
        "csv": CSV_MIME_TYPE,
        "xls": XLS_MIME_TYPE,
        "xlsx": XLSX_MIME_TYPE,
        "xlsm": XLSM_MIME_TYPE,
    }[file_format]
    safe_user_id = _canonical_uuid(user_id, "Usuário")
    resolved_org, _ = resolve_organization(
        safe_user_id,
        access_token,
        organization_id,
    )

    digest = hashlib.sha256(content).hexdigest()
    existing = _document_by_hash(resolved_org, digest, access_token)

    if existing:
        if existing.get("status") != "ready":
            raise ArchiveError(
                409,
                "Este documento está em processo de exclusão.",
            )
        if existing.get("file_format") != file_format:
            raise ArchiveError(
                409,
                "O conteúdo já foi arquivado com outro formato de arquivo.",
            )
        return existing, resolved_org, False

    document_id = str(uuid4())
    storage_path = (
        f"{resolved_org}/{safe_user_id}/"
        f"{document_id}.{file_format}"
    )

    _upload_storage_object(
        storage_path,
        content,
        mime_type,
        access_token,
    )

    payload = {
        "id": document_id,
        "organization_id": resolved_org,
        "uploaded_by": safe_user_id,
        "original_filename": safe_name,
        "file_format": file_format,
        "mime_type": mime_type,
        "size_bytes": len(content),
        "sha256": digest,
        "storage_path": storage_path,
        "status": "ready",
    }

    try:
        inserted = _rest_rows(
            "POST",
            "kael_documents",
            [("select", "*")],
            access_token,
            payload=payload,
            prefer="return=representation",
            service_role=True,
        )
    except ArchiveError as error:
        # The uploader's Storage RLS policy allows cleanup of the original
        # object if the trusted metadata insert fails.
        try:
            remove_storage_objects([storage_path], access_token)
        except ArchiveError:
            pass

        if error.status_code == 409:
            raced = _document_by_hash(
                resolved_org,
                digest,
                access_token,
            )
            if raced and raced.get("status") == "ready":
                return raced, resolved_org, False
        raise

    if not inserted:
        try:
            remove_storage_objects([storage_path], access_token)
        except ArchiveError:
            pass
        raise ArchiveError(
            502,
            "O arquivo foi armazenado, mas seu registro não foi criado.",
        )

    return inserted[0], resolved_org, True


def find_imported_document(
    filename: str,
    content: bytes,
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
) -> tuple[dict, str]:
    if not content:
        raise ArchiveError(400, "O arquivo está vazio.")

    if len(content) > MAX_FILE_SIZE:
        raise ArchiveError(413, "O arquivo ultrapassa o limite de 10 MB.")

    safe_name = _safe_filename(filename)
    file_format = PurePosixPath(safe_name).suffix.lower().lstrip(".")

    if file_format not in {"csv", "xls", "xlsx", "xlsm"}:
        raise ArchiveError(400, "Formato não suportado. Envie XLS, XLSX, XLSM ou CSV.")

    resolved_org, _ = resolve_organization(
        user_id,
        access_token,
        organization_id,
    )
    digest = hashlib.sha256(content).hexdigest()
    document = _document_by_hash(resolved_org, digest, access_token)

    if not document:
        raise ArchiveError(
            409,
            "Importe o arquivo antes de solicitar sua análise.",
        )

    if document.get("status") != "ready":
        raise ArchiveError(
            409,
            "Este documento está em processo de exclusão.",
        )
    if document.get("file_format") != file_format:
        raise ArchiveError(
            409,
            "O conteúdo importado não corresponde ao formato arquivado.",
        )

    return document, resolved_org


def save_analysis(
    document_id: str,
    organization_id: str,
    user_id: str,
    result: dict,
    access_token: str,
) -> dict:
    safe_document_id = _canonical_uuid(document_id, "Documento")
    safe_org_id = _canonical_uuid(organization_id, "Organização")
    safe_user_id = _canonical_uuid(user_id, "Usuário")

    try:
        serialized = json.dumps(
            result,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
    except (TypeError, ValueError):
        raise ArchiveError(400, "O resultado da análise não é válido.")

    if len(serialized) > MAX_ANALYSIS_JSON_SIZE:
        raise ArchiveError(
            413,
            "O resultado da análise ultrapassa o limite permitido.",
        )

    rows = _rest_rows(
        "POST",
        "kael_document_analyses",
        [("select", "id,document_id,organization_id,analyzed_by,engine_version,created_at")],
        access_token,
        payload={
            "document_id": safe_document_id,
            "organization_id": safe_org_id,
            "analyzed_by": safe_user_id,
            "engine_version": ANALYSIS_ENGINE_VERSION,
            "result": result,
        },
        prefer="return=representation",
        service_role=True,
    )

    if not rows:
        raise ArchiveError(
            502,
            "A análise foi calculada, mas não pôde ser arquivada.",
        )

    return rows[0]


def get_document_summary(
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
) -> dict:
    resolved_org, _ = resolve_organization(
        user_id,
        access_token,
        organization_id,
    )

    source_count = _rest_count(
        "kael_documents",
        [
            ("select", "id"),
            ("organization_id", f"eq.{resolved_org}"),
            ("status", "eq.ready"),
        ],
        access_token,
    )
    analysis_count = _rest_count(
        "kael_document_analyses",
        [
            ("select", "id"),
            ("organization_id", f"eq.{resolved_org}"),
        ],
        access_token,
    )

    return {
        "organization_id": resolved_org,
        "source_count": source_count,
        "analysis_count": analysis_count,
    }


def list_documents(
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
    *,
    limit: int = 100,
    offset: int = 0,
) -> tuple[list[dict], str, int, int, bool]:
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 200:
        raise ArchiveError(400, "O tamanho da página deve estar entre 1 e 200.")
    if isinstance(offset, bool) or not isinstance(offset, int) or not 0 <= offset <= 200000:
        raise ArchiveError(400, "O deslocamento da página é inválido.")

    resolved_org, _ = resolve_organization(
        user_id,
        access_token,
        organization_id,
    )
    rows = _rest_rows(
        "GET",
        "kael_documents",
        [
            (
                "select",
                "id,organization_id,uploaded_by,original_filename,file_format,size_bytes,status,created_at",
            ),
            ("organization_id", f"eq.{resolved_org}"),
            ("status", "eq.ready"),
            ("order", "created_at.desc,id.desc"),
            ("limit", str(limit + 1)),
            ("offset", str(offset)),
        ],
        access_token,
    )

    has_more = len(rows) > limit
    return rows[:limit], resolved_org, limit, offset, has_more


def get_document(
    document_id: str,
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
) -> tuple[dict, list[dict]]:
    safe_document_id = _canonical_uuid(document_id, "Documento")
    resolved_org, _ = resolve_organization(
        user_id,
        access_token,
        organization_id,
    )

    documents = _rest_rows(
        "GET",
        "kael_documents",
        [
            ("select", "id,organization_id,uploaded_by,original_filename,file_format,mime_type,size_bytes,sha256,status,created_at"),
            ("id", f"eq.{safe_document_id}"),
            ("organization_id", f"eq.{resolved_org}"),
            ("status", "eq.ready"),
            ("limit", "1"),
        ],
        access_token,
    )

    if not documents:
        raise ArchiveError(404, "Documento não encontrado.")

    analyses = _rest_rows(
        "GET",
        "kael_document_analyses",
        [
            ("select", "id,document_id,engine_version,result,created_at"),
            ("document_id", f"eq.{safe_document_id}"),
            ("organization_id", f"eq.{resolved_org}"),
            ("order", "created_at.desc"),
            ("limit", "1"),
        ],
        access_token,
    )

    return documents[0], analyses



def get_document_file(
    document_id: str,
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
) -> tuple[dict, bytes]:
    safe_document_id = _canonical_uuid(document_id, "Documento")
    resolved_org, _ = resolve_organization(
        user_id,
        access_token,
        organization_id,
    )

    documents = _rest_rows(
        "GET",
        "kael_documents",
        [
            (
                "select",
                "id,organization_id,uploaded_by,original_filename,file_format,mime_type,size_bytes,sha256,storage_path,status,created_at",
            ),
            ("id", f"eq.{safe_document_id}"),
            ("organization_id", f"eq.{resolved_org}"),
            ("status", "eq.ready"),
            ("limit", "1"),
        ],
        access_token,
    )

    if not documents:
        raise ArchiveError(404, "Documento não encontrado.")

    document = documents[0]
    uploader_id = _canonical_uuid(
        document.get("uploaded_by"),
        "Responsável pelo envio",
    )
    file_format = document.get("file_format")
    expected_mime_types = {
        "csv": CSV_MIME_TYPE,
        "xls": XLS_MIME_TYPE,
        "xlsx": XLSX_MIME_TYPE,
        "xlsm": XLSM_MIME_TYPE,
    }

    if file_format not in expected_mime_types:
        raise ArchiveError(502, "O formato arquivado do documento é inválido.")
    if document.get("mime_type") != expected_mime_types[file_format]:
        raise ArchiveError(502, "O tipo do arquivo arquivado é inválido.")

    expected_path = (
        f"{resolved_org}/{uploader_id}/"
        f"{safe_document_id}.{file_format}"
    )
    if document.get("storage_path") != expected_path:
        raise ArchiveError(502, "O caminho do arquivo arquivado é inválido.")

    expected_size = document.get("size_bytes")
    if (
        isinstance(expected_size, bool)
        or not isinstance(expected_size, int)
        or not 1 <= expected_size <= MAX_FILE_SIZE
    ):
        raise ArchiveError(502, "O tamanho do arquivo arquivado é inválido.")

    expected_digest = document.get("sha256")
    if not isinstance(expected_digest, str) or not re.fullmatch(
        r"[0-9a-f]{64}",
        expected_digest,
    ):
        raise ArchiveError(502, "A integridade do arquivo arquivado é inválida.")

    content = _download_storage_object(expected_path, access_token)
    if (
        len(content) != expected_size
        or hashlib.sha256(content).hexdigest() != expected_digest
    ):
        raise ArchiveError(
            502,
            "A integridade do arquivo original não pôde ser confirmada.",
        )

    return document, content


def _mark_document_deleting(
    document_ids: list[str],
    organization_id: str,
    access_token: str,
) -> list[dict]:
    base_url, _ = _require_supabase_config()
    changed: list[dict] = []

    for offset in range(0, len(document_ids), DELETE_BATCH_SIZE):
        batch = document_ids[offset:offset + DELETE_BATCH_SIZE]
        if not batch:
            continue

        params = urlencode([
            ("id", f"in.({','.join(batch)})"),
            ("organization_id", f"eq.{organization_id}"),
            ("status", "eq.ready"),
        ])
        url = f"{base_url}/rest/v1/kael_documents?{params}"
        payload = json.dumps({
            "status": "deleting",
            "deletion_requested_at": datetime.now(timezone.utc).isoformat(),
        }).encode("utf-8")

        rows = _request(
            "PATCH",
            url,
            access_token,
            body=payload,
            content_type="application/json",
            extra_headers={"Prefer": "return=representation"},
        )
        if rows is None:
            continue
        if not isinstance(rows, list):
            raise ArchiveError(
                502,
                "O banco retornou um estado de exclusão inesperado.",
            )
        changed.extend(rows)

    return changed


def _delete_document_rows(
    document_ids: list[str],
    organization_id: str,
    access_token: str,
) -> list[dict]:
    base_url, _ = _require_supabase_config()
    deleted: list[dict] = []

    for offset in range(0, len(document_ids), DELETE_BATCH_SIZE):
        batch = document_ids[offset:offset + DELETE_BATCH_SIZE]
        if not batch:
            continue

        params = urlencode([
            ("id", f"in.({','.join(batch)})"),
            ("organization_id", f"eq.{organization_id}"),
            ("status", "eq.deleting"),
        ])
        url = f"{base_url}/rest/v1/kael_documents?{params}"

        rows = _request(
            "DELETE",
            url,
            access_token,
            extra_headers={"Prefer": "return=representation"},
        )
        if rows is None:
            continue
        if not isinstance(rows, list):
            raise ArchiveError(
                502,
                "O banco retornou um resultado de exclusão inesperado.",
            )
        deleted.extend(rows)

    return deleted


def delete_document(
    document_id: str,
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
) -> dict:
    safe_document_id = _canonical_uuid(document_id, "Documento")
    resolved_org, role = resolve_organization(
        user_id,
        access_token,
        organization_id,
    )

    documents = _rest_rows(
        "GET",
        "kael_documents",
        [
            ("select", "id,organization_id,uploaded_by,storage_path,status"),
            ("id", f"eq.{safe_document_id}"),
            ("organization_id", f"eq.{resolved_org}"),
            ("limit", "1"),
        ],
        access_token,
    )

    if not documents:
        raise ArchiveError(404, "Documento não encontrado.")

    document = documents[0]
    if document.get("uploaded_by") != user_id and role not in {"owner", "admin"}:
        raise ArchiveError(
            403,
            "Somente o responsável pelo arquivo ou um administrador pode excluí-lo.",
        )

    if document.get("status") != "deleting":
        _mark_document_deleting(
            [safe_document_id],
            resolved_org,
            access_token,
        )
        still_ready = _rest_rows(
            "GET",
            "kael_documents",
            [
                ("select", "id"),
                ("id", f"eq.{safe_document_id}"),
                ("organization_id", f"eq.{resolved_org}"),
                ("status", "eq.ready"),
                ("limit", "1"),
            ],
            access_token,
        )
        if still_ready:
            raise ArchiveError(
                409,
                "A exclusão não foi confirmada pelo banco. Nenhum arquivo foi removido.",
            )

    # The object is deleted through Storage API, never by SQL. If the
    # process is retried after a partial failure, an already-removed object
    # is treated as completed and the relational row can still be removed.
    remove_storage_objects(
        [document["storage_path"]],
        access_token,
    )
    deleted_rows = _delete_document_rows(
        [safe_document_id],
        resolved_org,
        access_token,
    )

    if not deleted_rows:
        remaining = _rest_rows(
            "GET",
            "kael_documents",
            [
                ("select", "id,status"),
                ("id", f"eq.{safe_document_id}"),
                ("organization_id", f"eq.{resolved_org}"),
                ("limit", "1"),
            ],
            access_token,
        )
        if remaining:
            raise ArchiveError(
                409,
                "O arquivo foi removido do armazenamento, mas o registro ainda precisa ser reconciliado.",
            )

    return {"deleted": True, "document_id": safe_document_id}


def _all_documents_for_deletion(
    organization_id: str,
    access_token: str,
) -> list[dict]:
    documents: list[dict] = []
    offset = 0

    while True:
        batch = _rest_rows(
            "GET",
            "kael_documents",
            [
                ("select", "id,storage_path,status"),
                ("organization_id", f"eq.{organization_id}"),
                ("status", "in.(ready,deleting)"),
                ("order", "created_at.asc"),
                ("limit", str(PAGE_SIZE)),
                ("offset", str(offset)),
            ],
            access_token,
        )

        documents.extend(batch)

        if len(batch) < PAGE_SIZE:
            break

        offset += PAGE_SIZE

        if len(documents) > 200000:
            raise ArchiveError(
                413,
                "O volume de documentos excede o limite de exclusão em uma única operação.",
            )

    return documents


def delete_all_documents(
    user_id: str,
    access_token: str,
    organization_id: str | None = None,
) -> dict:
    resolved_org, role = resolve_organization(
        user_id,
        access_token,
        organization_id,
    )

    if role not in {"owner", "admin"}:
        raise ArchiveError(
            403,
            "A exclusão de todos os documentos exige permissão de proprietário ou administrador.",
        )

    # Take an explicit snapshot. Documents uploaded after this query are
    # deliberately excluded from this deletion request.
    documents = _all_documents_for_deletion(
        resolved_org,
        access_token,
    )

    if not documents:
        return {
            "deleted": True,
            "deleted_documents": 0,
            "deleted_files": 0,
            "organization_id": resolved_org,
        }

    document_ids = [
        _canonical_uuid(document.get("id"), "Documento")
        for document in documents
    ]
    ready_ids = [
        _canonical_uuid(document["id"], "Documento")
        for document in documents
        if document.get("status") == "ready"
    ]

    _mark_document_deleting(
        ready_ids,
        resolved_org,
        access_token,
    )

    # Abort before touching Storage if any snapshotted row is still marked
    # ready. A concurrent operation may already have deleted a row; missing
    # rows and rows in "deleting" state are safe to continue.
    still_ready = []
    for offset in range(0, len(ready_ids), DELETE_BATCH_SIZE):
        batch = ready_ids[offset:offset + DELETE_BATCH_SIZE]
        if not batch:
            continue
        still_ready.extend(_rest_rows(
            "GET",
            "kael_documents",
            [
                ("select", "id"),
                ("id", f"in.({','.join(batch)})"),
                ("organization_id", f"eq.{resolved_org}"),
                ("status", "eq.ready"),
                ("limit", str(DELETE_BATCH_SIZE)),
            ],
            access_token,
        ))

    if still_ready:
        raise ArchiveError(
            409,
            "A exclusão em massa não foi confirmada pelo banco. Nenhum arquivo foi removido.",
        )

    paths = [
        document["storage_path"]
        for document in documents
        if document.get("storage_path")
    ]
    deleted_files = remove_storage_objects(paths, access_token)
    deleted_rows = _delete_document_rows(
        document_ids,
        resolved_org,
        access_token,
    )

    deleted_ids = {row.get("id") for row in deleted_rows}
    remaining_ids = set(document_ids) - deleted_ids

    if remaining_ids:
        raise ArchiveError(
            409,
            "Alguns registros ainda precisam ser reconciliados. Execute a exclusão novamente para concluir os itens pendentes.",
        )

    return {
        "deleted": True,
        "deleted_documents": len(deleted_rows),
        "deleted_files": deleted_files,
        "organization_id": resolved_org,
    }

