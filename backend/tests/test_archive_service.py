import hashlib
import unittest
from unittest.mock import call, patch

from archive_service import (
    ArchiveError,
    delete_all_documents,
    delete_document,
    find_imported_document,
    get_document_summary,
    get_document_file,
    save_imported_document,
)

USER_ID = "21000000-0000-4000-8000-000000000001"
OTHER_USER_ID = "21000000-0000-4000-8000-000000000002"
ORG_ID = "31000000-0000-4000-8000-000000000001"
DOC_ID = "41000000-0000-4000-8000-000000000001"
TOKEN = "test-access-token"


class ArchiveServiceTests(unittest.TestCase):
    @patch("archive_service._rest_url", return_value="https://example.test/rest/v1/kael_documents?select=id")
    @patch("archive_service._request", return_value=(None, {"content-range": "*/34"}))
    def test_rest_count_reads_exact_postgrest_content_range(
        self,
        request_mock,
        url_mock,
    ):
        from archive_service import _rest_count

        count = _rest_count(
            "kael_documents",
            [("select", "id")],
            TOKEN,
        )

        self.assertEqual(count, 34)
        self.assertEqual(request_mock.call_args.args[0], "HEAD")
        self.assertEqual(
            request_mock.call_args.kwargs["extra_headers"],
            {"Prefer": "count=exact", "Range": "0-0"},
        )
        self.assertTrue(request_mock.call_args.kwargs["include_headers"])

    @patch("archive_service._rest_count", side_effect=[12, 7])
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "owner"))
    def test_dashboard_summary_counts_ready_sources_and_saved_analyses(
        self,
        resolve_mock,
        count_mock,
    ):
        summary = get_document_summary(USER_ID, TOKEN)

        self.assertEqual(
            summary,
            {
                "organization_id": ORG_ID,
                "source_count": 12,
                "analysis_count": 7,
            },
        )
        self.assertEqual(count_mock.call_count, 2)
        self.assertEqual(count_mock.call_args_list[0].args[0], "kael_documents")
        self.assertEqual(count_mock.call_args_list[1].args[0], "kael_document_analyses")

    @patch("archive_service._rest_rows")
    @patch("archive_service._upload_storage_object")
    @patch("archive_service._document_by_hash", return_value=None)
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "owner"))
    def test_save_import_uploads_original_before_creating_metadata(
        self,
        resolve_mock,
        hash_mock,
        upload_mock,
        rest_mock,
    ):
        rest_mock.return_value = [{
            "id": DOC_ID,
            "organization_id": ORG_ID,
            "uploaded_by": USER_ID,
            "original_filename": "relatorio.csv",
            "file_format": "csv",
            "status": "ready",
        }]

        document, organization_id, created = save_imported_document(
            "relatorio.csv",
            b"Empresa,Vendas\nA,10\n",
            USER_ID,
            TOKEN,
        )

        self.assertEqual(document["id"], DOC_ID)
        self.assertEqual(organization_id, ORG_ID)
        self.assertTrue(created)
        upload_mock.assert_called_once()
        self.assertEqual(rest_mock.call_args.args[0], "POST")
        self.assertEqual(rest_mock.call_args.args[1], "kael_documents")
        self.assertEqual(
            rest_mock.call_args.kwargs["payload"]["storage_path"].split("/")[0],
            ORG_ID,
        )
        self.assertEqual(
            rest_mock.call_args.kwargs["payload"]["uploaded_by"],
            USER_ID,
        )
        self.assertTrue(rest_mock.call_args.kwargs["service_role"])

    @patch("archive_service._upload_storage_object")
    @patch(
        "archive_service._document_by_hash",
        return_value={
            "id": DOC_ID,
            "file_format": "xlsx",
            "status": "ready",
        },
    )
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "owner"))
    def test_same_content_cannot_be_reused_with_different_file_format(
        self,
        resolve_mock,
        hash_mock,
        upload_mock,
    ):
        with self.assertRaises(ArchiveError) as raised:
            save_imported_document(
                "renamed.csv",
                b"same bytes",
                USER_ID,
                TOKEN,
            )

        self.assertEqual(raised.exception.status_code, 409)
        upload_mock.assert_not_called()

    @patch(
        "archive_service._document_by_hash",
        return_value={
            "id": DOC_ID,
            "file_format": "xlsx",
            "status": "ready",
        },
    )
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "member"))
    def test_analysis_rejects_file_format_mismatch(
        self,
        resolve_mock,
        hash_mock,
    ):
        with self.assertRaises(ArchiveError) as raised:
            find_imported_document(
                "renamed.csv",
                b"same bytes",
                USER_ID,
                TOKEN,
            )

        self.assertEqual(raised.exception.status_code, 409)

    @patch("archive_service._rest_rows")
    def test_analysis_snapshot_uses_server_only_insert(self, rest_mock):
        rest_mock.return_value = [{
            "id": "51000000-0000-4000-8000-000000000001",
            "document_id": DOC_ID,
            "organization_id": ORG_ID,
            "analyzed_by": USER_ID,
        }]

        from archive_service import save_analysis

        saved = save_analysis(
            DOC_ID,
            ORG_ID,
            USER_ID,
            {"filename": "relatorio.csv", "sheets": []},
            TOKEN,
        )

        self.assertEqual(
            saved["id"],
            "51000000-0000-4000-8000-000000000001",
        )
        self.assertTrue(rest_mock.call_args.kwargs["service_role"])

    @patch("archive_service._request", return_value=[])
    @patch("archive_service.settings.SUPABASE_SECRET_KEY", "sb_secret_test_key")
    def test_new_secret_key_is_sent_as_apikey_without_bearer(
        self,
        request_mock,
    ):
        from archive_service import _rest_rows

        _rest_rows(
            "POST",
            "kael_documents",
            [("select", "id")],
            TOKEN,
            payload={"id": DOC_ID},
            service_role=True,
        )

        args, kwargs = request_mock.call_args
        self.assertIsNone(args[2])
        self.assertEqual(kwargs["api_key_override"], "sb_secret_test_key")

    @patch("archive_service._request", return_value=[])
    @patch("archive_service.settings.SUPABASE_SECRET_KEY", "eyJlegacy_service_role_jwt")
    def test_legacy_service_role_jwt_keeps_bearer_compatibility(
        self,
        request_mock,
    ):
        from archive_service import _rest_rows

        _rest_rows(
            "POST",
            "kael_documents",
            [("select", "id")],
            TOKEN,
            payload={"id": DOC_ID},
            service_role=True,
        )

        args, kwargs = request_mock.call_args
        self.assertEqual(args[2], "eyJlegacy_service_role_jwt")
        self.assertEqual(
            kwargs["api_key_override"],
            "eyJlegacy_service_role_jwt",
        )

    @patch("archive_service._request")
    @patch("archive_service.settings.SUPABASE_SECRET_KEY", "")
    def test_server_only_insert_fails_closed_without_secret_key(
        self,
        request_mock,
    ):
        from archive_service import _rest_rows

        with self.assertRaises(ArchiveError) as raised:
            _rest_rows(
                "POST",
                "kael_documents",
                [("select", "id")],
                TOKEN,
                payload={"id": DOC_ID},
                service_role=True,
            )

        self.assertEqual(raised.exception.status_code, 503)
        request_mock.assert_not_called()

    @patch("archive_service._delete_document_rows", return_value=[{"id": DOC_ID}])
    @patch("archive_service.remove_storage_objects", return_value=1)
    @patch("archive_service._mark_document_deleting")
    @patch("archive_service._rest_rows")
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "member"))
    def test_uploader_can_delete_own_document(
        self,
        resolve_mock,
        rest_mock,
        mark_mock,
        remove_mock,
        delete_mock,
    ):
        rest_mock.side_effect = [[{
            "id": DOC_ID,
            "organization_id": ORG_ID,
            "uploaded_by": USER_ID,
            "storage_path": f"{ORG_ID}/{USER_ID}/{DOC_ID}.csv",
            "status": "ready",
        }], []]

        result = delete_document(
            DOC_ID,
            USER_ID,
            TOKEN,
            ORG_ID,
        )

        self.assertTrue(result["deleted"])
        mark_mock.assert_called_once_with([DOC_ID], ORG_ID, TOKEN)
        remove_mock.assert_called_once_with(
            [f"{ORG_ID}/{USER_ID}/{DOC_ID}.csv"],
            TOKEN,
        )
        delete_mock.assert_called_once_with([DOC_ID], ORG_ID, TOKEN)

    @patch("archive_service.remove_storage_objects")
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "member"))
    @patch("archive_service._rest_rows")
    def test_member_cannot_delete_another_members_document(
        self,
        rest_mock,
        resolve_mock,
        remove_mock,
    ):
        rest_mock.return_value = [{
            "id": DOC_ID,
            "organization_id": ORG_ID,
            "uploaded_by": OTHER_USER_ID,
            "storage_path": f"{ORG_ID}/{OTHER_USER_ID}/{DOC_ID}.csv",
            "status": "ready",
        }]

        with self.assertRaises(ArchiveError) as raised:
            delete_document(DOC_ID, USER_ID, TOKEN, ORG_ID)

        self.assertEqual(raised.exception.status_code, 403)
        remove_mock.assert_not_called()

    @patch("archive_service._all_documents_for_deletion")
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "member"))
    def test_member_cannot_delete_all_organization_documents(
        self,
        resolve_mock,
        all_documents_mock,
    ):
        with self.assertRaises(ArchiveError) as raised:
            delete_all_documents(USER_ID, TOKEN, ORG_ID)

        self.assertEqual(raised.exception.status_code, 403)
        all_documents_mock.assert_not_called()

    @patch("archive_service._delete_document_rows")
    @patch("archive_service.remove_storage_objects", return_value=2)
    @patch("archive_service._mark_document_deleting")
    @patch("archive_service._rest_rows", return_value=[])
    @patch("archive_service._all_documents_for_deletion")
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "owner"))
    def test_bulk_delete_targets_only_the_initial_document_snapshot(
        self,
        resolve_mock,
        all_documents_mock,
        rest_mock,
        mark_mock,
        remove_mock,
        delete_mock,
    ):
        second_id = "41000000-0000-4000-8000-000000000002"
        all_documents_mock.return_value = [
            {
                "id": DOC_ID,
                "storage_path": f"{ORG_ID}/{USER_ID}/{DOC_ID}.csv",
                "status": "ready",
            },
            {
                "id": second_id,
                "storage_path": f"{ORG_ID}/{OTHER_USER_ID}/{second_id}.xlsx",
                "status": "deleting",
            },
        ]
        delete_mock.return_value = [{"id": DOC_ID}, {"id": second_id}]

        result = delete_all_documents(USER_ID, TOKEN, ORG_ID)

        self.assertTrue(result["deleted"])
        self.assertEqual(result["deleted_documents"], 2)
        self.assertEqual(result["deleted_files"], 2)
        mark_mock.assert_called_once_with([DOC_ID], ORG_ID, TOKEN)
        remove_mock.assert_called_once_with(
            [
                f"{ORG_ID}/{USER_ID}/{DOC_ID}.csv",
                f"{ORG_ID}/{OTHER_USER_ID}/{second_id}.xlsx",
            ],
            TOKEN,
        )
        delete_mock.assert_called_once_with(
            [DOC_ID, second_id],
            ORG_ID,
            TOKEN,
        )


    @patch("archive_service._download_storage_object", return_value=b"csv,data\\n1,2\\n")
    @patch("archive_service._rest_rows")
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "member"))
    def test_get_document_file_is_tenant_scoped_and_checks_integrity(
        self,
        resolve_mock,
        rest_mock,
        download_mock,
    ):
        content = b"csv,data\\n1,2\\n"
        expected_path = f"{ORG_ID}/{USER_ID}/{DOC_ID}.csv"
        document = {
            "id": DOC_ID,
            "organization_id": ORG_ID,
            "uploaded_by": USER_ID,
            "original_filename": "dados.csv",
            "file_format": "csv",
            "mime_type": "text/csv",
            "size_bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest(),
            "storage_path": expected_path,
            "status": "ready",
        }
        rest_mock.return_value = [document]

        result_document, result_content = get_document_file(
            DOC_ID,
            USER_ID,
            TOKEN,
            ORG_ID,
        )

        self.assertEqual(result_document, document)
        self.assertEqual(result_content, content)
        params = rest_mock.call_args.args[2]
        self.assertIn(("organization_id", f"eq.{ORG_ID}"), params)
        self.assertIn(("status", "eq.ready"), params)
        download_mock.assert_called_once_with(expected_path, TOKEN)
        resolve_mock.assert_called_once_with(USER_ID, TOKEN, ORG_ID)

    @patch("archive_service._download_storage_object", return_value=b"tampered")
    @patch("archive_service._rest_rows")
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "member"))
    def test_get_document_file_rejects_digest_mismatch(
        self,
        resolve_mock,
        rest_mock,
        download_mock,
    ):
        content = b"original"
        document = {
            "id": DOC_ID,
            "organization_id": ORG_ID,
            "uploaded_by": USER_ID,
            "original_filename": "dados.csv",
            "file_format": "csv",
            "mime_type": "text/csv",
            "size_bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest(),
            "storage_path": f"{ORG_ID}/{USER_ID}/{DOC_ID}.csv",
            "status": "ready",
        }
        rest_mock.return_value = [document]

        with self.assertRaises(ArchiveError) as raised:
            get_document_file(DOC_ID, USER_ID, TOKEN, ORG_ID)

        self.assertEqual(raised.exception.status_code, 502)
        self.assertIn("integridade", raised.exception.detail.lower())
        download_mock.assert_called_once()

    @patch("archive_service._download_storage_object")
    @patch("archive_service._rest_rows")
    @patch("archive_service.resolve_organization", return_value=(ORG_ID, "member"))
    def test_get_document_file_rejects_storage_path_outside_document_identity(
        self,
        resolve_mock,
        rest_mock,
        download_mock,
    ):
        content = b"original"
        document = {
            "id": DOC_ID,
            "organization_id": ORG_ID,
            "uploaded_by": OTHER_USER_ID,
            "original_filename": "dados.csv",
            "file_format": "csv",
            "mime_type": "text/csv",
            "size_bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest(),
            "storage_path": f"{ORG_ID}/{USER_ID}/{DOC_ID}.csv",
            "status": "ready",
        }
        rest_mock.return_value = [document]

        with self.assertRaises(ArchiveError) as raised:
            get_document_file(DOC_ID, USER_ID, TOKEN, ORG_ID)

        self.assertEqual(raised.exception.status_code, 502)
        self.assertIn("caminho", raised.exception.detail.lower())
        download_mock.assert_not_called()



if __name__ == "__main__":
    unittest.main()
