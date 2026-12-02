from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from auth import require_authenticated_user
from spreadsheet_service import MAX_FILE_SIZE, read_spreadsheet

router = APIRouter(
    prefix="/api/spreadsheets",
    tags=["Planilhas"],
)


@router.post("/import")
async def import_spreadsheet(
    file: UploadFile = File(...),
    _current_user: dict = Depends(require_authenticated_user),
):
    if not file.filename:
        raise HTTPException(
            status_code=400,
            detail="Selecione um arquivo.",
        )

    try:
        content = await file.read(MAX_FILE_SIZE + 1)

        if len(content) > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=413,
                detail="O arquivo ultrapassa o limite de 10 MB.",
            )

        return read_spreadsheet(file.filename, content)

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error

    finally:
        await file.close()
