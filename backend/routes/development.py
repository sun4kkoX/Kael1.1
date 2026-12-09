from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

import settings
from auth import require_platform_admin
from development_organization_service import (
    DevelopmentOrganizationError,
    create_development_organization,
)

router = APIRouter(
    prefix="/api/development/organizations",
    tags=["Desenvolvimento interno"],
)


class DevelopmentOrganizationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    slug: str = Field(
        min_length=3,
        max_length=63,
        pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$",
    )

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError("O nome precisa ter pelo menos 2 caracteres.")
        return value

    @field_validator("slug", mode="before")
    @classmethod
    def normalize_slug(cls, value: str) -> str:
        return value.strip().lower()


@router.post("", status_code=201)
def create_internal_development_organization(
    payload: DevelopmentOrganizationRequest,
    current_admin: dict = Depends(require_platform_admin),
):
    # This is an internal testing facility, not a customer-facing free plan.
    if not settings.KAEL_ENABLE_FREE_DEVELOPMENT_ORG:
        raise HTTPException(
            status_code=404,
            detail="Recurso interno não habilitado.",
        )

    try:
        organization_id = create_development_organization(
            current_admin["id"],
            payload.name,
            payload.slug,
        )
    except DevelopmentOrganizationError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail=error.detail,
        ) from error

    return {
        "organization_id": organization_id,
        "name": payload.name,
        "slug": payload.slug,
        "access": "internal_development",
        "commercial_plan": None,
    }
