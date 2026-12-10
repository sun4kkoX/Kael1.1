import { forwardSpreadsheetUpload } from "@/lib/kael/spreadsheets";

export async function POST(request: Request) {
  return forwardSpreadsheetUpload(request, "intelligence");
}
