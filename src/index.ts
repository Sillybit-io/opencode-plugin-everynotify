// Bundle the definition helper without pulling in the SDK's schema exports.
import * as Plugin from "@opencode/plugin/promise/plugin";
import * as path from "path";
import { loadConfig } from "./config";
import { createDispatcher } from "./dispatcher";
import { createLogger } from "./logger";
import type { EventType } from "./types";

function setup(ctx: Plugin.Context): Plugin.Cleanup {
  const { directory } = ctx.location;
  const projectName = path.basename(directory);
  const { config, warnings } = loadConfig(directory);
  const logger = createLogger(config);
  for (const warning of warnings) logger.warn(warning);

  const { dispatch, flush, cancelPending } = createDispatcher(config, logger);
  const controller = new AbortController();
  const { signal } = controller;
  const events = ctx.event.subscribe({
    types: [
      "session.execution.succeeded",
      "session.execution.failed",
      "permission.asked",
      "form.created",
    ],
    signal,
  });

  async function onBeforeExit(): Promise<void> {
    try {
      await flush();
    } catch (error) {
      logger.error(`Exit flush failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function consumeEvents(): Promise<void> {
    for await (const event of events) {
      if (signal.aborted) break;
      // The server stream can also carry events from other plugin locations.
      if (event.location && event.location.directory !== directory) continue;

      try {
        let eventType: EventType;
        let eventMessage: string | undefined;
        switch (event.type) {
          case "session.execution.succeeded":
            eventType = "complete";
            break;
          case "session.execution.failed":
            eventType = "error";
            eventMessage = event.data.error.message || event.data.error.type || "Unknown error";
            break;
          case "permission.asked":
            eventType = "permission";
            break;
          case "form.created":
            if (event.data.form.metadata?.kind !== "question") continue;
            eventType = "question";
            eventMessage = event.data.form.fields
              .map((field) => field.description?.trim())
              .filter(Boolean)
              .join("\n");
            break;
          default:
            continue;
        }
        const sessionID = event.type === "form.created"
          ? event.data.form.sessionID
          : event.data.sessionID;
        if (!sessionID || config.events[eventType] === false) continue;

        let elapsedSeconds: number | null = null;
        let assistantText: string | undefined;
        let scopeConfirmed = event.location !== undefined;
        try {
          const session = await ctx.session.get({ sessionID }, { signal });
          if (session.location.directory !== directory) continue;
          scopeConfirmed = true;
          if (eventType === "complete" && session.parentID) {
            eventType = "subagent_complete";
            if (config.events.subagent_complete === false) continue;
          }

          // The Promise plugin API exposes the active context, not compacted history.
          const messages = await ctx.session.context({ sessionID }, { signal });
          const firstUser = messages.find((message) => message.type === "user");
          if (firstUser) {
            elapsedSeconds = Math.floor((Date.now() - firstUser.time.created) / 1000);
          }
          const lastAssistant = [...messages].reverse().find((message) => message.type === "assistant");
          assistantText = lastAssistant?.content.filter((part) => part.type === "text").at(-1)?.text.trim();
        } catch {
          // Best-effort enrichment; never send an event whose location is unknown.
        }
        if (!scopeConfirmed || signal.aborted) continue;

        let message = eventMessage || assistantText || "Task completed";
        if (elapsedSeconds !== null) {
          message += ` (elapsed: ${Math.floor(elapsedSeconds / 60)}m ${elapsedSeconds % 60}s)`;
        }
        await dispatch({
          eventType,
          title: `[${eventType}] ${projectName || "opencode"}`,
          message,
          projectName,
          timestamp: Date.now(),
          sessionID,
          elapsedSeconds,
        });
      } catch (error) {
        logger.error(`Event handler failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  process.once("beforeExit", onBeforeExit);
  void consumeEvents().catch((error: unknown) => {
    if (!signal.aborted) {
      logger.error(`Event subscription failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  return () => {
    controller.abort();
    process.off("beforeExit", onBeforeExit);
    cancelPending();
  };
}

const EverynotifyPlugin = Plugin.define({ id: "sillybit.everynotify", setup });
export default EverynotifyPlugin;
export { EverynotifyPlugin };
