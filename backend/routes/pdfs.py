from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from auth import require_authenticated_user
from pdf_insights_service import generate_pdf_insights
from pdf_service import MAX_FILE_SIZE, read_pdf

router = APIRouter(
    prefix="/api/pdfs",
    tags=["PDFs"],
)


async def read_upload(file: UploadFile):
    if not file.filename:
        raise HTTPException(
            status_code=400,
            detail="Selecione um arquivo PDF.",
        )

    content = await file.read(MAX_FILE_SIZE + 1)

    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="O PDF ultrapassa o limite de 10 MB.",
        )

    return file.filename, content


@router.post("/read")
async def read_pdf_endpoint(
    file: UploadFile = File(...),
    _current_user: dict = Depends(require_authenticated_user),
):
    try:
        filename, content = await read_upload(file)
        return read_pdf(filename, content)

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error

    finally:
        await file.close()


@router.post("/analyze")
async def analyze_pdf_endpoint(
    file: UploadFile = File(...),
    _current_user: dict = Depends(require_authenticated_user),
):
    try:
        filename, content = await read_upload(file)

        document = read_pdf(filename, content)
        insights = generate_pdf_insights(document)

        return {
            **document,
            "insights": insights,
        }

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error

    finally:
        await file.close()
