/**
 * Tests for process exit flush behavior
 *
 * Covers listener cleanup and delivery of queued notifications on flush.
 */

import {
  describe,
  test,
  expect,
  mock,
  beforeAll,
  afterAll,
  spyOn,
  beforeEach,
} from "bun:test";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import type { ServiceSendFunction } from "../types";

let fakeHomeDir: string;
let tempDir: string;
let homedirSpy: ReturnType<typeof spyOn>;

const mockPushoverSend = mock<ServiceSendFunction>(() => Promise.resolve());

mock.module("../services/pushover", () => ({ send: mockPushoverSend }));
mock.module("../services/telegram", () => ({
  send: mock(() => Promise.resolve()),
}));
mock.module("../services/slack", () => ({
  send: mock(() => Promise.resolve()),
}));
mock.module("../services/discord", () => ({
  send: mock(() => Promise.resolve()),
}));

describe("Process Exit Flush", () => {
  beforeAll(() => {
    fakeHomeDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "everynotify-exit-home-"),
    );
    homedirSpy = spyOn(os, "homedir").mockReturnValue(fakeHomeDir);

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "everynotify-exit-"));
    const configDir = path.join(tempDir, ".opencode");
    fs.mkdirSync(configDir, { recursive: true });

    fs.writeFileSync(
      path.join(configDir, ".everynotify.json"),
      JSON.stringify({
        pushover: {
          enabled: true,
          token: "test-token",
          userKey: "test-user",
          priority: 0,
        },
        telegram: { enabled: false, botToken: "", chatId: "" },
        slack: { enabled: false, webhookUrl: "" },
        discord: { enabled: false, webhookUrl: "" },
        delay: 300,
      }),
    );
  });

  afterAll(() => {
    homedirSpy.mockRestore();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    if (fakeHomeDir) fs.rmSync(fakeHomeDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    mockPushoverSend.mockClear();
  });

  test("plugin removes its beforeExit listener on unload", async () => {
    const { default: EverynotifyPlugin } = await import("../index");
    const listenerCount = process.listenerCount("beforeExit");
    const cleanup = await EverynotifyPlugin.setup({
      location: { directory: tempDir },
      event: { subscribe: async function* () {} },
    } as Parameters<typeof EverynotifyPlugin.setup>[0]);

    try {
      expect(process.listenerCount("beforeExit")).toBe(listenerCount + 1);
    } finally {
      await cleanup?.();
    }
    expect(process.listenerCount("beforeExit")).toBe(listenerCount);
  });

  test("flush sends pending delayed events that would otherwise be lost", async () => {
    const { createDispatcher } = await import("../dispatcher");

    const mockLogger = { error: mock(() => {}), warn: mock(() => {}) };
    const config = {
      pushover: {
        enabled: true,
        token: "test-token",
        userKey: "test-user",
        priority: 0,
      },
      telegram: { enabled: false, botToken: "", chatId: "" },
      slack: { enabled: false, webhookUrl: "" },
      discord: { enabled: false, webhookUrl: "" },
      log: { enabled: false },
      events: {
        complete: true,
        subagent_complete: true,
        error: true,
        permission: true,
        question: true,
      },
      truncateFrom: "end" as const,
      delay: 600,
    };

    const { dispatch, flush } = createDispatcher(config, mockLogger);

    await dispatch({
      eventType: "complete",
      title: "test",
      message: "would be lost without flush",
      projectName: "test",
      timestamp: Date.now(),
      sessionID: "s1",
      elapsedSeconds: 5,
    });

    await dispatch({
      eventType: "question",
      title: "test",
      message: "also pending",
      projectName: "test",
      timestamp: Date.now(),
      sessionID: "s2",
      elapsedSeconds: 3,
    });

    expect(mockPushoverSend).toHaveBeenCalledTimes(0);

    await flush();

    expect(mockPushoverSend).toHaveBeenCalledTimes(2);
  });
});
