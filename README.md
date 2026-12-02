# EveryNotify — Multi-Service Notifications for opencode

[![npm version](https://img.shields.io/npm/v/@sillybit/opencode-plugin-everynotify.svg)](https://www.npmjs.com/package/@sillybit/opencode-plugin-everynotify)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

EveryNotify is a lightweight, zero-dependency notification plugin for [OpenCode](https://opencode.ai/) designed to keep you informed about your AI-driven development sessions. It dispatches notifications to multiple services simultaneously, ensuring you stay updated on task progress, errors, and interaction requests, even when you're not actively monitoring your terminal.

## Overview

In long-running development tasks or deep research sessions, it's common to switch focus while opencode works in the background. EveryNotify bridges the gap between your terminal and your preferred notification device, allowing you to react quickly when opencode requires input or has finished its work.

### Why EveryNotify?

- **Multitasking Efficiency**: Walk away from your desk while opencode processes complex requests.
- **Immediate Awareness**: Get notified the instant an error occurs or a permission is requested.
- **Centralized Logs**: Use Slack, Discord, or Telegram as a secondary history of your opencode sessions.
- **Universal Reach**: Works across desktop and mobile through native service apps.

## Features

- ✅ **4 Notification Services**: Native support for Pushover, Telegram, Slack, and Discord.
- ✅ **Automatic Event Detection**: Notifies on session and subagent completion, execution failures, permission prompts, and questions.
- ✅ **Session Details**: Notifications include the project name and elapsed time when available.
- ✅ **Intelligent Delay-and-Replace**: Holds notifications for a configurable delay (default: 120s), replacing duplicates with the latest. Only the final notification sends after activity settles.
- ✅ **Fault Tolerance**: Isolated service calls ensure that a failure in one provider doesn't block others.
- ✅ **Zero Runtime Dependencies**: Built entirely on standard Node.js APIs and native `fetch()`.
- ✅ **Privacy & Control**: Completely opt-in; no notifications are sent until you enable and configure a service.
- ✅ **Event Filtering**: Selectively enable or disable notifications for specific event types.
- ✅ **Rich Content**: Notifications include the actual assistant response text for better context.
- ✅ **Truncation Direction**: Choose whether to keep the beginning or end of long messages when they exceed service limits.

## Installation

This source tree targets OpenCode **2.4.3**. The published EveryNotify `0.5.0` still uses the OpenCode v1 plugin API. On OpenCode v1, pin it in `opencode.json`:

```json
{
  "plugin": ["@sillybit/opencode-plugin-everynotify@0.5.0"]
}
```

## Using with opencode

To use the v2 port before it is published, run `bun install` and `bun run build` from this checkout. Add the checkout directory to `plugins` in `~/.config/opencode/opencode.json` (all projects) or your project's `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-plugin-everynotify"]
}
```

Remove any v1 EveryNotify entry when switching to v2. Your existing [`.everynotify.json` settings](#configuration) still work. Restart OpenCode after changing those settings so the plugin reads them again.

## Configuration

EveryNotify utilizes a simple JSON configuration file named `.everynotify.json`. The plugin aggregates configuration from two potential scopes:

1. **Global Configuration**: `~/.config/opencode/.everynotify.json`
   _Use this for your default tokens and webhook URLs across all projects._
2. **Project Configuration**: `.opencode/.everynotify.json` (inside your project directory)
   _Use this to override settings or redirect notifications for a specific repository._

### Example Configuration

Create your `.everynotify.json` with the tokens for the services you want to use. You can enable multiple services at once.

```json
{
  "pushover": {
    "enabled": true,
    "token": "KzG789...your_app_token",
    "userKey": "uQi678...your_user_key",
    "priority": 0
  },
  "telegram": {
    "enabled": true,
    "botToken": "123456:ABC-DEF...your_bot_token",
    "chatId": "987654321"
  },
  "slack": {
    "enabled": false,
    "webhookUrl": "https://hooks.slack.com/services/T000/B000/XXXX"
  },
  "discord": {
    "enabled": false,
    "webhookUrl": "https://discord.com/api/webhooks/0000/XXXX"
  },
  "log": {
    "enabled": true,
    "level": "warn"
  },
  "events": {
    "complete": true,
    "subagent_complete": true,
    "error": true,
    "permission": false,
    "question": true
  },
  "truncateFrom": "end",
  "delay": 120
}
```

## Configuration Options

### Event Filtering

You can control which events trigger notifications by adding an `events` block to your `.everynotify.json`. All events are enabled (`true`) by default to ensure backward compatibility.

| Event               | Description                                                                |
| ------------------- | -------------------------------------------------------------------------- |
| `complete`          | The main OpenCode session finished successfully. Turning this off also disables subagent completion notifications. |
| `subagent_complete` | A child session finished successfully.                                     |
| `error`             | A session execution failed.                                                |
| `permission`        | opencode is waiting for you to grant permission for a tool or file access. |
| `question`          | The built-in `question` tool opened a prompt for your input.                 |

### Message Truncation

Each notification service has a maximum message length (e.g., Pushover: 1024 chars, Discord: 2000 chars). When a message exceeds the limit, EveryNotify truncates it and adds `...` as an indicator.

The `truncateFrom` option controls which part of the message is kept:

| Value     | Behavior                           | Best For                                      |
| --------- | ---------------------------------- | --------------------------------------------- |
| `"end"`   | Keep beginning, trim end (default) | When the start of the message has the context |
| `"start"` | Keep end, trim beginning           | When the conclusion/result at the end matters |

**Global setting** applies to all services:

```json
{
  "truncateFrom": "start"
}
```

**Per-service override** — for example, keep message endings on Pushover but beginnings on Slack:

```json
{
  "truncateFrom": "end",
  "pushover": {
    "enabled": true,
    "token": "...",
    "userKey": "...",
    "truncateFrom": "start"
  }
}
```

Service-level `truncateFrom` takes priority over the global setting.

### Notification Delay

EveryNotify includes an intelligent delay-and-replace system that consolidates rapid notifications into a single, final message. When a notification is triggered, it's held for a configurable delay period (default: 120 seconds). If another notification of the same event type arrives during this window, the old one is cancelled and replaced with the new one, and the timer resets. Only the final notification sends after activity settles.

This feature prevents notification floods when opencode sends multiple messages in quick succession while still working.

**How it works:**

- **Delayed events**: `complete`, `subagent_complete`, and `question` events are held for the configured delay
- **Immediate events**: `error` and `permission` events bypass the delay and send immediately (they're time-sensitive)
- **Replacement logic**: Each event type has its own independent timer. New events of the same type replace pending ones

**Configuration:**

| Setting        | Description                        | Default |
| -------------- | ---------------------------------- | ------- |
| `"delay": 120` | Delay in seconds before sending    | 120     |
| `"delay": 0`   | Disable feature (send immediately) | -       |

**Example:**

```json
{
  "delay": 120,
  "pushover": {
    "enabled": true,
    "token": "...",
    "userKey": "..."
  }
}
```

**Known Limitation:**

Unloading or reloading the plugin cancels queued notifications. Delivery at process exit is best effort; a forced exit or crash can drop pending messages.

### Rich Message Content

EveryNotify provides rich context in its notifications by extracting the assistant's last response. Instead of generic "Task completed" messages, you receive the actual summary or answer provided by opencode.

**Notification Priority:**

1. **Errors**: The specific error message always takes top priority.
2. **Assistant Text**: The actual text from the assistant's final response.
3. **Fallback**: If no text is found, it defaults to a generic "Task completed" message.

**Message Format Example:**

```text
[complete] my-project
I've successfully implemented the authentication system with JWT tokens and refresh token rotation. The API endpoints are secured and tests are passing. (elapsed: 2m 18s)
```

### File-Based Logging

EveryNotify includes an optional file-based logging system to help you troubleshoot service delivery or configuration issues without cluttering your terminal.

```json
{
  "log": {
    "enabled": true,
    "level": "warn"
  }
}
```

**Options:**

- `enabled`: Set to `true` to activate file-based logging (default: `false`).
- `level`: The minimum severity to log.
  - `"error"`: Only records failed service dispatches and critical system errors.
  - `"warn"`: Records errors plus non-critical warnings like missing configuration files (default).

**Log File Details:**

- **Location**: `~/.config/opencode/.everynotify.log`
- **Format**: `[ISO-8601] [LEVEL] [EveryNotify] Message`
- **Rotation**: Logs are automatically rotated every 7 days (based on file modification time).
- **Cleanup**: EveryNotify maintains a maximum of 4 rotated files (e.g., `.everynotify.log.2026-02-01`), automatically deleting the oldest.

**Example Entry:**

```text
[2026-02-08T14:30:45.123Z] [ERROR] [EveryNotify] Service dispatch failed: Pushover: Network timeout
[2026-02-08T14:30:45.456Z] [WARN] [EveryNotify] Config file not found at ~/.config/opencode/.everynotify.json
```

## Usage

EveryNotify is a "fire-and-forget" plugin. Once you have [registered it with opencode](#using-with-opencode) and [configured](#configuration) at least one service with `"enabled": true`, it runs automatically. opencode loads the plugin at startup; EveryNotify then listens for events and sends notifications in the background with no further action needed.

Notifications include the event type, project name, and, when available, assistant text and elapsed time.

Example:
`[complete] my-project: I've finished the refactor. (elapsed: 12m 30s)`

Notifications are dispatched to all services marked as `"enabled": true`.

## Supported Services

| Service      | Requirements        | Recommended For                 | Setup Link                                                                |
| ------------ | ------------------- | ------------------------------- | ------------------------------------------------------------------------- |
| **Pushover** | App Token, User Key | High-priority mobile alerts     | [Pushover API](https://pushover.net/api)                                  |
| **Telegram** | Bot Token, Chat ID  | Instant messaging & groups      | [Telegram Bots](https://core.telegram.org/bots)                           |
| **Slack**    | Webhook URL         | Team collaboration & logging    | [Slack Webhooks](https://api.slack.com/messaging/webhooks)                |
| **Discord**  | Webhook URL         | Community & server-based alerts | [Discord Webhooks](https://discord.com/developers/docs/resources/webhook) |

## Advanced Features

### Priority Management (Pushover)

For Pushover users, you can customize the `priority` level:

- `-2`: Lowest priority (no notification)
- `-1`: Quiet notification
- `0`: Normal priority (default)
- `1`: High priority (bypasses quiet hours)
- `2`: Emergency priority (requires acknowledgment)

### Message Truncation Direction

See [Message Truncation](#message-truncation) under Configuration Options for details on the `truncateFrom` setting. This is especially useful for services with tight message limits like Pushover (1024 chars), where the end of a message often contains the most important information (the result or conclusion).

### Session Enrichment

EveryNotify measures elapsed time from the first user message still in OpenCode's active session context. After compaction, that may be later than the start of the session.

### Project Overrides

EveryNotify uses the settings for the session's project directory. Project settings merge with global settings, so explicitly disable any globally enabled service that should not receive notifications from that project.

## Development

Developers looking to extend EveryNotify or add new service providers should consult [AGENTS.md](./AGENTS.md).

### Build & Test Workflow

The project uses [Bun](https://bun.sh) for lightning-fast development:

- **Install Dependencies**: `bun install`
- **Build Plugin**: `bun run build`
- **Run Tests**: `bun test`
- **Type Check**: `bun run typecheck`

## Contributing

We welcome contributions of all kinds!

1. **Bug Reports**: Open an issue describing the bug and your environment.
2. **Feature Requests**: Propose new services or event hooks via issues.
3. **Pull Requests**: Follow the existing code style (2-space indent, strict TypeScript) and ensure all tests pass.

## License

Distributed under the **MIT License**. See `LICENSE` for more information.

## Credits

Created by **[Sillybit](https://sillybit.io)** — Pixel Perfect Innovation.

Built with ❤️ for the opencode community.
