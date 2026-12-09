import { execFile, spawn } from "child_process";
import path from "path";
import { promisify } from "util";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

function runEditorDbCli(
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(process.cwd(), "scripts", "editor_db_cli.py");
    const child = spawn("python3", [scriptPath], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      try {
        const parsed = JSON.parse(stdout || "{}") as Record<string, unknown>;
        if (code !== 0 || parsed.error) {
          reject(
            new Error(
              String(parsed.error || stderr || `Editor DB CLI failed (${code})`)
            )
          );
          return;
        }
        resolve(parsed);
      } catch {
        reject(
          new Error(
            stderr || stdout || `Editor DB CLI returned non-JSON (exit ${code})`
          )
        );
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

export async function GET() {
  try {
    const data = await runEditorDbCli({ action: "get_all" });
    return NextResponse.json(data);
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to read editor DB" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "export_bundles") {
      const scriptPath = path.join(
        process.cwd(),
        "scripts",
        "compile_world_bundles.py"
      );
      const { stdout, stderr } = await execFileAsync(
        "uv",
        ["run", "--with", "shapely", scriptPath],
        { cwd: process.cwd(), timeout: 120_000 }
      );
      return NextResponse.json({
        ok: true,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    }

    const result = await runEditorDbCli(body);
    return NextResponse.json(result);
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Editor mutation failed" },
      { status: 500 }
    );
  }
}
