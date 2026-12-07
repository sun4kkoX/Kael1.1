import unittest
from fastapi.testclient import TestClient
from main import app

class AuthApiTests(unittest.TestCase):
    def test_protected_endpoints_reject_missing_token(self):
        client = TestClient(app)
        cases = [
            ("/api/spreadsheets/plan", {"json": {"organization_id": "a2100000-0000-4000-8000-000000000001", "request_id": "a2200000-0000-4000-8000-000000000001", "instruction": "Criar planilha"}}),
            ("/api/spreadsheets/import", {"files": {"file": ("a.csv", b"A\n1\n", "text/csv")}}),
            ("/api/spreadsheets/analyze", {"files": {"file": ("a.csv", b"A\n1\n", "text/csv")}}),
            ("/api/pdfs/read", {"files": {"file": ("a.pdf", b"invalid", "application/pdf")}}),
            ("/api/pdfs/analyze", {"files": {"file": ("a.pdf", b"invalid", "application/pdf")}}),
        ]
        try:
            for path, data in cases:
                with self.subTest(path=path):
                    response = client.post(path, **data)
                    self.assertEqual(response.status_code, 401, response.text)
        finally:
            client.close()

if __name__ == "__main__":
    unittest.main()
