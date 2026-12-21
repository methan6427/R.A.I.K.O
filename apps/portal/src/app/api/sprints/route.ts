import { connection, type NextRequest } from "next/server";
import { sprints } from "@/lib/github";
import { fail, json } from "@/lib/respond";

/** The sprint plan matched to commits, tests and releases. `?fresh=1` skips the shared 30 s cache. */
export async function GET(request: NextRequest) {
  await connection();
  try {
    return json(await sprints(request.nextUrl.searchParams.has("fresh")));
  } catch (e) {
    return fail(e);
  }
}
