from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.security import HTTPAuthorizationCredentials
from urllib.parse import quote

from archive_service import (
    ArchiveError,
    delete_all_documents,
    delete_document,
    get_document,
    get_document_file,
    get_document_summary,
    list_documents,
)
from auth import bearer, require_authenticated_user
from spreadsheet_service import read_spreadsheet

router = APIRouter(
    prefix="/api/documents",
    tags=["Documentos"],
)


def _require_access_token(
    credentials: HTTPAuthorizationCredentials | None,
) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=401,
            detail="Autenticação necessária.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return credentials.credentials


def _archive_http_error(error: ArchiveError) -> HTTPException:
    return HTTPException(
        status_code=error.status_code,
        detail=error.detail,
    )


@router.get("")
def list_archived_documents(
    response: Response,
    organization_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0, le=200000),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    response.headers["Cache-Control"] = "no-store"

    try:
        access_token = _require_access_token(credentials)
        documents, resolved_org, page_size, page_offset, has_more = list_documents(
            current_user["id"],
            access_token,
            organization_id,
            limit=limit,
            offset=offset,
        )
        return {
            "organization_id": resolved_org,
            "documents": documents,
            "pagination": {
                "limit": page_size,
                "offset": page_offset,
                "has_more": has_more,
            },
        }
    except ArchiveError as error:
        raise _archive_http_error(error) from error


@router.get("/summary")
def read_document_summary(
    response: Response,
    organization_id: str | None = Query(default=None),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    response.headers["Cache-Control"] = "no-store"

    try:
        access_token = _require_access_token(credentials)
        return get_document_summary(
            current_user["id"],
            access_token,
            organization_id,
        )
    except ArchiveError as error:
        raise _archive_http_error(error) from error


@router.get("/{document_id}")
def read_archived_document(
    document_id: str,
    response: Response,
    organization_id: str | None = Query(default=None),
    include_preview: bool = Query(default=False),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    response.headers["Cache-Control"] = "no-store"

    try:
        access_token = _require_access_token(credentials)
        document, analyses = get_document(
            document_id,
            current_user["id"],
            access_token,
            organization_id,
        )
        result = {
            "organization_id": document["organization_id"],
            "document": document,
            "analyses": analyses,
        }

        if include_preview:
            archived_document, file_content = get_document_file(
                document_id,
                current_user["id"],
                access_token,
                document["organization_id"],
            )
            if archived_document["id"] != document["id"]:
                raise HTTPException(
                    status_code=409,
                    detail="O arquivo recuperado não corresponde ao documento solicitado.",
                )
            try:
                preview = read_spreadsheet(
                    archived_document["original_filename"],
                    file_content,
                )
            except ValueError as error:
                raise HTTPException(
                    status_code=502,
                    detail="O arquivo foi recuperado, mas não foi possível reconstruir sua prévia.",
                ) from error

            result["preview"] = {
                **preview,
                "organization_id": document["organization_id"],
                "document_id": document["id"],
                "stored": True,
                "already_existed": True,
            }

        return result
    except ArchiveError as error:
        raise _archive_http_error(error) from error


@router.get("/{document_id}/file")
def download_archived_document(
    document_id: str,
    organization_id: str | None = Query(default=None),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    try:
        access_token = _require_access_token(credentials)
        document, file_content = get_document_file(
            document_id,
            current_user["id"],
            access_token,
            organization_id,
        )
        filename = quote(document["original_filename"], safe="")
        return Response(
            content=file_content,
            media_type=document["mime_type"],
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
                "Content-Length": str(len(file_content)),
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )
    except ArchiveError as error:
        raise _archive_http_error(error) from error


@router.delete("")
def remove_all_archived_documents(
    organization_id: str | None = Query(default=None),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    try:
        access_token = _require_access_token(credentials)
        return delete_all_documents(
            current_user["id"],
            access_token,
            organization_id,
        )
    except ArchiveError as error:
        raise _archive_http_error(error) from error


@router.delete("/{document_id}")
def remove_archived_document(
    document_id: str,
    organization_id: str | None = Query(default=None),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    try:
        access_token = _require_access_token(credentials)
        return delete_document(
            document_id,
            current_user["id"],
            access_token,
            organization_id,
        )
    except ArchiveError as error:
        raise _archive_http_error(error) from error
