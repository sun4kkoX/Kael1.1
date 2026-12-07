from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from auth import require_authenticated_user
from pdf_insights_service import generate_pdf_insights
from pdf_service import MAX_FILE_SIZE, read_pdf

router = APIRouter(
    prefix="/api/pdfs",
    tags=["PDFs"],
)


def _analyze_pdf(filename: str, content: bytes) -> dict:
    """Run PDF parsing and insight generation outside the async event loop."""
    document = read_pdf(filename, content)
    return {
        **document,
        "insights": generate_pdf_insights(document),
    }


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
        return await run_in_threadpool(read_pdf, filename, content)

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

        return await run_in_threadpool(
            _analyze_pdf,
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
