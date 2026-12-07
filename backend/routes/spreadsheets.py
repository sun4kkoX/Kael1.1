from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from analysis_service import analyze_table
from auth import require_authenticated_user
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


def _analyze_spreadsheet(filename: str, content: bytes) -> dict:
    """Run parsing and CPU-bound pandas work outside the async event loop."""
    spreadsheet = read_spreadsheet_for_analysis(filename, content)
    analyzed_sheets = []

    for sheet in spreadsheet["sheets"]:
        result = analyze_table(sheet["columns"], sheet["rows"])
        insights = generate_insights(result)
        dashboard = build_dashboard(result, sheet["rows"])
        analyzed_sheets.append({
            "name": sheet["name"],
            **result,
            "insights": insights,
            "dashboard": dashboard,
        })

    return {
        "filename": spreadsheet["filename"],
        "format": spreadsheet["format"],
        "sheet_count": len(analyzed_sheets),
        "sheets": analyzed_sheets,
    }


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


@router.post("/import")
async def import_spreadsheet(
    file: UploadFile = File(...),
    _current_user: dict = Depends(require_authenticated_user),
):
    try:
        filename, content = await read_upload(file)
        return await run_in_threadpool(read_spreadsheet, filename, content)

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
    _current_user: dict = Depends(require_authenticated_user),
):
    try:
        filename, content = await read_upload(file)

        return await run_in_threadpool(
            _analyze_spreadsheet,
            filename,
            content,
        )

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error

    finally:
        await file.close()
