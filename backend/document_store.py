"""Trusted document-folder RPC client.

Folder mutations never run with the end-user JWT or direct table grants.
"""
from __future__ import annotations

from typing import Any, Literal

from ai_usage import AIUsageError, _rpc, _single_row


FolderAction = Literal["create", "rename", "delete", "move"]


def manage_document_folder(
    *,
    action: FolderAction,
    organization_id: str,
    actor_user_id: str,
    folder_id: str | None = None,
    document_id: str | None = None,
    folder_name: str | None = None,
) -> dict[str, Any]:
    if action == "create":
        result = _rpc(
            "create_kael_document_folder",
            {
                "p_organization_id": organization_id,
                "p_actor_user_id": actor_user_id,
                "p_name": folder_name,
            },
        )
        return _single_row(result, "create_kael_document_folder")

    if action == "rename":
        result = _rpc(
            "rename_kael_document_folder",
            {
                "p_organization_id": organization_id,
                "p_actor_user_id": actor_user_id,
                "p_folder_id": folder_id,
                "p_name": folder_name,
            },
        )
        return _single_row(result, "rename_kael_document_folder")

    if action == "delete":
        result = _rpc(
            "delete_kael_document_folder",
            {
                "p_organization_id": organization_id,
                "p_actor_user_id": actor_user_id,
                "p_folder_id": folder_id,
            },
        )
        if result is not True:
            raise AIUsageError(
                "A pasta não foi removida.",
                code="KAEL_DOCUMENT_FOLDER_DELETE_FAILED",
            )
        return {"deleted": True}

    if action == "move":
        result = _rpc(
            "move_kael_document_to_folder",
            {
                "p_organization_id": organization_id,
                "p_actor_user_id": actor_user_id,
                "p_document_id": document_id,
                "p_folder_id": folder_id,
            },
        )
        return _single_row(result, "move_kael_document_to_folder")

    raise AIUsageError(
        "Ação de pasta inválida.",
        code="KAEL_DOCUMENT_FOLDER_ACTION_INVALID",
        status_code=422,
    )
