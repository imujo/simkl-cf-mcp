import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Env, Props } from "../env";
import { WRITE } from "../env";
import { APP_VERSION, Simkl } from "../simkl/client";
import { type LibraryItem, loadLibrary } from "../simkl/library";
import { type Context, INSTRUCTIONS, TOOLS } from "./tools";

/**
 * /mcp, reached only with a valid access token: the OAuth provider checks it and hands over the
 * grant's props. No sessions; each request gets its own server, with write tools only when the
 * user allowed changes.
 */
export const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const props = (ctx as ExecutionContext<Props>).props;
    const context = contextFor(env, props);
    const write = props.scope.includes(WRITE);
    const handler = createMcpHandler(
      () => {
        const server = new McpServer(
          { name: "simkl", title: "Simkl", version: APP_VERSION },
          { instructions: INSTRUCTIONS },
        );
        for (const tool of TOOLS) {
          if (tool.effect === "read" || write) tool.register(server, context);
        }
        return server;
      },
      { maxRequestBodySize: 256 * 1024 },
    );
    const response = await handler.fetch(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  },
} satisfies ExportedHandler<Env>;

export function contextFor(env: Env, props: Props): Context {
  const simkl = new Simkl(env.SIMKL_CLIENT_ID, props.simkl.accessToken);
  let library: Promise<LibraryItem[]> | undefined;
  return {
    simkl,
    userId: props.userId,
    library: () => {
      library ??= loadLibrary(env.LIBRARY_KV, simkl, props.userId);
      return library;
    },
  };
}
