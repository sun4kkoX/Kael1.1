import { forwardIntelligenceRequest } from "@/lib/kael/intelligence";

type RouteContext = {
  params: Promise<{ action: string[] }>;
};

export async function POST(request: Request, context: RouteContext) {
  const { action } = await context.params;
  return forwardIntelligenceRequest(request, action.join("/"));
}
