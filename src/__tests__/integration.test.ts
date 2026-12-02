/**
 * Integration Tests for EveryNotify Plugin
 *
 * Tests the full plugin lifecycle:
 * - Plugin initialization with a mocked v2 context and event stream
 * - Session enrichment (session.get/context)
 * - Event type detection and dispatch
 * - Error handling (unknown events, disabled services)
 */

import {
  describe,
  test,
  expect,
  mock,
  beforeEach,
  beforeAll,
  afterAll,
  spyOn,
} from "bun:test";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import type { NotificationPayload } from "../types";

let tempDir: string;
let fakeHomeDir: string;
let homedirSpy: ReturnType<typeof spyOn>;
let mockPushoverSend: any;
let mockTelegramSend: any;
let mockSlackSend: any;
let mockDiscordSend: any;
let EverynotifyPlugin: any;

describe("EverynotifyPlugin Integration", () => {
  beforeAll(async () => {
    fakeHomeDir = fs.mkdtempSync(path.join(os.tmpdir(), "everynotify-home-"));
    homedirSpy = spyOn(os, "homedir").mockReturnValue(fakeHomeDir);

    tempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "everynotify-integration-"),
    );
    const configDir = path.join(tempDir, ".opencode");
    fs.mkdirSync(configDir, { recursive: true });

    const testConfig = {
      pushover: {
        enabled: true,
        token: "test-token",
        userKey: "test-user",
        priority: 0,
      },
      telegram: {
        enabled: true,
        botToken: "test-bot-token",
        chatId: "test-chat-id",
      },
      slack: {
        enabled: true,
        webhookUrl: "https://hooks.slack.com/test",
      },
      discord: {
        enabled: true,
        webhookUrl: "https://discord.com/api/webhooks/test",
      },
      delay: 0,
    };

    fs.writeFileSync(
      path.join(configDir, ".everynotify.json"),
      JSON.stringify(testConfig),
    );

    mockPushoverSend = mock(() => Promise.resolve());
    mockTelegramSend = mock(() => Promise.resolve());
    mockSlackSend = mock(() => Promise.resolve());
    mockDiscordSend = mock(() => Promise.resolve());

    mock.module("../services/pushover", () => ({
      send: mockPushoverSend,
    }));

    mock.module("../services/telegram", () => ({
      send: mockTelegramSend,
    }));

    mock.module("../services/slack", () => ({
      send: mockSlackSend,
    }));

    mock.module("../services/discord", () => ({
      send: mockDiscordSend,
    }));

    mock.module("../logger", () => ({
      createLogger: mock(() => ({
        error: mock(() => {}),
        warn: mock(() => {}),
      })),
      getLogFilePath: mock(() => "/tmp/test.log"),
    }));

    const indexModule = await import("../index");
    EverynotifyPlugin = indexModule.default;
  });

  afterAll(() => {
    homedirSpy.mockRestore();
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    if (fakeHomeDir) {
      fs.rmSync(fakeHomeDir, { recursive: true, force: true });
    }
  });

  beforeEach(() => {
    mockPushoverSend.mockClear();
    mockTelegramSend.mockClear();
    mockSlackSend.mockClear();
    mockDiscordSend.mockClear();
  });

  function createMockPluginInput(options: {
    directory?: string;
    sessionDirectory?: string;
    parentID?: string;
    messages?: { type: string; time: { created: number }; content?: { type: string; text: string }[] }[];
  } = {}) {
    const location = { directory: options.directory ?? tempDir };
    let events: unknown[] = [];
    let drained: () => void;
    const input = {
      location,
      event: {
        subscribe: mock(async function* (_options: { signal: AbortSignal }) {
          yield* events;
          drained();
        }),
      },
      session: {
        get: mock(async () => ({
          location: { directory: options.sessionDirectory ?? location.directory },
          parentID: options.parentID,
        })),
        context: mock(async () => options.messages ?? []),
      },
    };

    return {
      ...input,
      async emit(...batch: unknown[]) {
        events = batch;
        const done = new Promise<void>((resolve) => { drained = resolve; });
        const cleanup = await EverynotifyPlugin.setup(input);
        try {
          await done;
        } finally {
          await cleanup();
        }
        expect(input.event.subscribe.mock.calls[0][0].signal.aborted).toBe(true);
      },
    };
  }

  test("plugin subscribes to the four v2 event types", async () => {
    const mockInput = createMockPluginInput();
    await mockInput.emit();
    expect(mockInput.event.subscribe).toHaveBeenCalledWith({
      types: ["session.execution.succeeded", "session.execution.failed", "permission.asked", "form.created"],
      signal: expect.any(AbortSignal),
    });
  });

  test("session.execution.succeeded dispatches completion with the last assistant text", async () => {
    const mockInput = createMockPluginInput({
      messages: [
        { type: "user", time: { created: Date.now() - 60000 } },
        {
          type: "assistant",
          time: { created: Date.now() },
          content: [
            { type: "text", text: "Earlier text" },
            { type: "text", text: " Finished. " },
            { type: "reasoning", text: "Not sent" },
          ],
        },
      ],
    });

    await mockInput.emit({
      type: "session.execution.succeeded",
      data: { sessionID: "test-session-123" },
    });

    // Verify all services were called
    expect(mockPushoverSend).toHaveBeenCalledTimes(1);
    expect(mockTelegramSend).toHaveBeenCalledTimes(1);
    expect(mockSlackSend).toHaveBeenCalledTimes(1);
    expect(mockDiscordSend).toHaveBeenCalledTimes(1);

    // Verify payload structure
    const payload = mockPushoverSend.mock.calls[0][1] as NotificationPayload;
    expect(payload.eventType).toBe("complete");
    expect(payload.title).toContain("[complete]");
    expect(payload.message).toMatch(/^Finished\. \(elapsed:/);
    expect(payload.projectName).toBeTruthy();
    expect(payload.sessionID).toBe("test-session-123");
    expect(payload.elapsedSeconds).toBeGreaterThan(0);
  });

  test("a successful child session dispatches subagent completion", async () => {
    const mockInput = createMockPluginInput({
      parentID: "parent-session-id",
    });

    await mockInput.emit({
      type: "session.execution.succeeded",
      data: { sessionID: "subagent-session-123" },
    });

    // Verify dispatch occurred
    expect(mockPushoverSend).toHaveBeenCalledTimes(1);

    // Verify event type is adjusted for subagent
    const payload = mockPushoverSend.mock.calls[0][1] as NotificationPayload;
    expect(payload.eventType).toBe("subagent_complete");
    expect(payload.title).toContain("[subagent_complete]");
  });

  test("session.execution.failed dispatches an error with the failure message", async () => {
    const mockInput = createMockPluginInput();

    await mockInput.emit({
      type: "session.execution.failed",
      data: {
        sessionID: "test-session-456",
        error: { type: "UnknownError", message: "Unhandled exception in task" },
      },
    });

    // Verify dispatch occurred
    expect(mockPushoverSend).toHaveBeenCalledTimes(1);

    // Verify payload contains error message
    const payload = mockPushoverSend.mock.calls[0][1] as NotificationPayload;
    expect(payload.eventType).toBe("error");
    expect(payload.title).toContain("[error]");
    expect(payload.message).toContain("Unhandled exception in task");
  });

  test("permission.asked dispatches exactly one permission notification", async () => {
    const mockInput = createMockPluginInput();

    await mockInput.emit({
      type: "permission.asked",
      data: { id: "per_test", sessionID: "test-session-789", action: "edit", resources: [] },
    });

    // Verify dispatch occurred
    expect(mockPushoverSend).toHaveBeenCalledTimes(1);

    // Verify payload
    const payload = mockPushoverSend.mock.calls[0][1] as NotificationPayload;
    expect(payload.eventType).toBe("permission");
    expect(payload.title).toContain("[permission]");
  });

  test("form.created dispatches the built-in question text instead of assistant text", async () => {
    const mockInput = createMockPluginInput({
      messages: [{
        type: "assistant",
        time: { created: Date.now() },
        content: [{ type: "text", text: "Earlier assistant response" }],
      }],
    });

    await mockInput.emit(
      { type: "form.created", data: { form: { sessionID: "other-form" } } },
      {
        type: "form.created",
        data: {
          form: {
            sessionID: "question-session",
            metadata: { kind: "question" },
            fields: [
              { title: "Choice", description: "Do you prefer A or B?" },
              { title: "Timing", description: "When should we start?" },
            ],
          },
        },
      },
    );

    // Verify dispatch occurred
    expect(mockPushoverSend).toHaveBeenCalledTimes(1);

    // Verify payload
    const payload = mockPushoverSend.mock.calls[0][1] as NotificationPayload;
    expect(payload.eventType).toBe("question");
    expect(payload.title).toContain("[question]");
    expect(payload.message).toBe("Do you prefer A or B?\nWhen should we start?");
    expect(payload.sessionID).toBe("question-session");
  });

  test("events from another location never reach the project's destinations", async () => {
    const mockInput = createMockPluginInput({ sessionDirectory: `${tempDir}-other` });
    const event = { type: "session.execution.succeeded", data: { sessionID: "other-session" } };
    await mockInput.emit(
      { ...event, location: { directory: `${tempDir}-other` } },
      event,
    );
    expect(mockInput.session.get).toHaveBeenCalledTimes(1);
    expect(mockInput.session.context).not.toHaveBeenCalled();
    expect(mockPushoverSend).not.toHaveBeenCalled();
  });

  test("unknown and interrupted events do not dispatch", async () => {
    const mockInput = createMockPluginInput();
    await mockInput.emit({ type: "unknown.event.type" }, { type: "session.execution.interrupted" });

    expect(mockPushoverSend).toHaveBeenCalledTimes(0);
    expect(mockTelegramSend).toHaveBeenCalledTimes(0);
    expect(mockSlackSend).toHaveBeenCalledTimes(0);
    expect(mockDiscordSend).toHaveBeenCalledTimes(0);
  });

  test("all services disabled → plugin loads without error, zero dispatches", async () => {
    const disabledTempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "everynotify-disabled-"),
    );
    const disabledConfigDir = path.join(disabledTempDir, ".opencode");
    fs.mkdirSync(disabledConfigDir, { recursive: true });

    const disabledConfig = {
      pushover: { enabled: false, token: "", userKey: "", priority: 0 },
      telegram: { enabled: false, botToken: "", chatId: "" },
      slack: { enabled: false, webhookUrl: "" },
      discord: { enabled: false, webhookUrl: "" },
    };

    fs.writeFileSync(
      path.join(disabledConfigDir, ".everynotify.json"),
      JSON.stringify(disabledConfig),
    );

    const mockInput = createMockPluginInput({ directory: disabledTempDir });
    await mockInput.emit({
      type: "session.execution.succeeded",
      data: { sessionID: "test-session-000" },
    });

    expect(mockPushoverSend).toHaveBeenCalledTimes(0);
    expect(mockTelegramSend).toHaveBeenCalledTimes(0);
    expect(mockSlackSend).toHaveBeenCalledTimes(0);
    expect(mockDiscordSend).toHaveBeenCalledTimes(0);

    fs.rmSync(disabledTempDir, { recursive: true, force: true });
  });

  test("an SDK failure falls back only when event location is known", async () => {
    const mockInput = createMockPluginInput();
    mockInput.session.get.mockRejectedValue(new Error("SDK error"));
    const event = {
      type: "session.execution.succeeded",
      data: { sessionID: "test-session-sdk-fail" },
    };
    await mockInput.emit(event, { ...event, location: mockInput.location });

    expect(mockPushoverSend).toHaveBeenCalledTimes(1);

    const payload = mockPushoverSend.mock.calls[0][1] as NotificationPayload;
    expect(payload.eventType).toBe("complete");
    expect(payload.elapsedSeconds).toBeNull();
    expect(payload.sessionID).toBe("test-session-sdk-fail");
  });

  test("elapsed time calculation: first user message timestamp", async () => {
    const startTime = Date.now() - 120000; // 2 minutes ago
    const mockInput = createMockPluginInput({
      messages: [
        { type: "system", time: { created: startTime - 10000 } },
        { type: "user", time: { created: startTime } },
        { type: "assistant", time: { created: startTime + 5000 }, content: [] },
        { type: "user", time: { created: startTime + 10000 } },
      ],
    });

    await mockInput.emit({
      type: "session.execution.succeeded",
      data: { sessionID: "test-session-elapsed" },
    });

    // Verify dispatch occurred
    expect(mockPushoverSend).toHaveBeenCalledTimes(1);

    // Verify elapsed time is calculated from first user message
    const payload = mockPushoverSend.mock.calls[0][1] as NotificationPayload;
    expect(payload.elapsedSeconds).toBeGreaterThanOrEqual(120); // At least 2 minutes
    expect(payload.elapsedSeconds).toBeLessThan(125); // Less than 2m 5s (allow some slack)
    expect(payload.message).toContain("2m"); // Message contains formatted time
  });

  test("project name extracted from directory basename", async () => {
    const projectTempDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "my-awesome-project-"),
    );
    const projectConfigDir = path.join(projectTempDir, ".opencode");
    fs.mkdirSync(projectConfigDir, { recursive: true });

    fs.writeFileSync(
      path.join(projectConfigDir, ".everynotify.json"),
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
        delay: 0,
      }),
    );

    const mockInput = createMockPluginInput({ directory: projectTempDir });
    await mockInput.emit({
      type: "session.execution.succeeded",
      data: { sessionID: "test-session-project-name" },
    });

    expect(mockPushoverSend).toHaveBeenCalledTimes(1);

    const payload = mockPushoverSend.mock.calls[0][1] as NotificationPayload;
    expect(payload.projectName).toContain("my-awesome-project");
    expect(payload.title).toContain("my-awesome-project");

    fs.rmSync(projectTempDir, { recursive: true, force: true });
  });

  test("delay: 0 config sends events immediately without queuing", async () => {
    const mockInput = createMockPluginInput();

    await mockInput.emit(
      { type: "session.execution.succeeded", data: { sessionID: "test-session-nodelay-1" } },
      { type: "session.execution.succeeded", data: { sessionID: "test-session-nodelay-2" } },
    );
    expect(mockPushoverSend).toHaveBeenCalledTimes(2);
  });
});
