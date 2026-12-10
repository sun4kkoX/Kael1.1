from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.security import HTTPAuthorizationCredentials

from analysis_service import analyze_table
from archive_service import (
    ArchiveError,
    find_imported_document,
    save_analysis,
    save_imported_document,
)
from auth import bearer, require_authenticated_user
from dashboard_service import build_dashboard
from insights_service import generate_insights
from spreadsheet_service import (
    MAX_FILE_SIZE,
    read_spreadsheet,
    read_spreadsheet_for_analysis,
)

router = APIRouter(
    prefix="/api/spreadsheets",
    tags=["Planilhas"],
)


async def read_upload(file: UploadFile):
    if not file.filename:
        raise HTTPException(
            status_code=400,
            detail="Selecione um arquivo.",
        )

    content = await file.read(MAX_FILE_SIZE + 1)

    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="O arquivo ultrapassa o limite de 10 MB.",
        )

    return file.filename, content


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


@router.post("/import")
async def import_spreadsheet(
    file: UploadFile = File(...),
    organization_id: str | None = Form(default=None),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    try:
        access_token = _require_access_token(credentials)
        filename, content = await read_upload(file)

        # Validate and parse the workbook before persisting its original.
        result = read_spreadsheet(filename, content)

        document, resolved_org, created = save_imported_document(
            result["filename"],
            content,
            current_user["id"],
            access_token,
            organization_id,
        )

        return {
            **result,
            "organization_id": resolved_org,
            "document_id": document["id"],
            "stored": True,
            "already_existed": not created,
        }

    except ArchiveError as error:
        raise _archive_http_error(error) from error

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error

    finally:
        await file.close()


@router.post("/analyze")
async def analyze_spreadsheet(
    file: UploadFile = File(...),
    organization_id: str | None = Form(default=None),
    current_user: dict = Depends(require_authenticated_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    try:
        access_token = _require_access_token(credentials)
        filename, content = await read_upload(file)

        # Normalize the workbook type before matching the archived record.
        # This also recognizes an XLSM uploaded with an accidental .xlsx suffix.
        validated_spreadsheet = read_spreadsheet(filename, content)

        # Only analyze a file that was imported and archived successfully.
        document, resolved_org = find_imported_document(
            validated_spreadsheet["filename"],
            content,
            current_user["id"],
            access_token,
            organization_id,
        )

        spreadsheet = read_spreadsheet_for_analysis(
            validated_spreadsheet["filename"],
            content,
        )

        analyzed_sheets = []

        for sheet in spreadsheet["sheets"]:
            result = analyze_table(
                sheet["columns"],
                sheet["rows"],
            )

            insights = generate_insights(result)

            dashboard = build_dashboard(
                result,
                sheet["rows"],
            )

            analyzed_sheets.append({
                "name": sheet["name"],
                **result,
                "insights": insights,
                "dashboard": dashboard,
            })

        response = {
            "filename": spreadsheet["filename"],
            "format": spreadsheet["format"],
            "sheet_count": len(analyzed_sheets),
            "sheets": analyzed_sheets,
        }

        saved_analysis = save_analysis(
            document["id"],
            resolved_org,
            current_user["id"],
            response,
            access_token,
        )

        return {
            **response,
            "organization_id": resolved_org,
            "document_id": document["id"],
            "analysis_id": saved_analysis["id"],
            "analysis_saved": True,
        }

    except ArchiveError as error:
        raise _archive_http_error(error) from error

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error

    finally:
        await file.close()
