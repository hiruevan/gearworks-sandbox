# Gear Works Sandbox

The isolated JavaScript execution environment for [Gear Works](https://gearworks.org).

The Gear Works Sandbox runs student-created projects independently of the main Gear Works editor. It provides a controlled runtime for executing JavaScript, rendering graphics, handling input, playing audio, and communicating with the editor.

**Production:** https://sandbox.gearworks.org  
**Main Website:** https://gearworks.org  
**Main Repository:** https://github.com/hiruevan/gearworks  
**Sandbox Repository:** https://github.com/hiruevan/gearworks-sandbox

---

## Overview

The Gear Works Sandbox is designed to separate user-created JavaScript from the main editor.

Instead of executing project code directly inside the editor, Gear Works loads the sandbox in a separate iframe. The sandbox then creates a dedicated Web Worker to execute the project.

This architecture helps prevent project execution from interfering with the editor and provides mechanisms for monitoring, limiting, and terminating project execution.

### Features

- **Isolated execution:** Projects execute in a dedicated Web Worker.
- **Canvas rendering:** Graphics are rendered using `OffscreenCanvas` and the Canvas 2D API.
- **Input handling:** Keyboard and mouse input are communicated to running projects.
- **Asset support:** Projects can access their supplied images and sounds.
- **Audio playback:** Projects can play and loop audio.
- **Syntax validation:** Acorn detects JavaScript syntax errors before execution.
- **Error reporting:** Syntax errors, runtime exceptions, and project failures are reported to the editor with useful source locations.
- **Execution monitoring:** A heartbeat watchdog detects unresponsive projects and terminates their workers.
- **Allocation protection:** Instrumented allocation budgets and resource-specific limits help prevent excessive resource consumption.
- **Session validation:** Communication between the editor and sandbox is restricted using origin, source-window, initialization, and session-token checks.
- **Content restrictions:** Content Security Policy restrictions limit access to external resources.

---

## Architecture

The sandbox consists of several components that work together to execute projects.

| File | Responsibility |
|---|---|
| `runtime.html` | Entry point for the sandbox iframe. |
| `runtime.css` | Styles the sandbox runtime and canvas. |
| `runtime.js` | Handles editor communication, session management, input, audio, and project lifecycle. |
| `projectWorker.js` | Initializes the dedicated worker and project execution environment. |
| `projectExecutor.js` | Provides the project execution environment, programming API, instrumentation, and resource protections. |
| `acorn.js` | JavaScript parser used for syntax validation. |
| `CNAME` | Configures the production GitHub Pages domain. |

### Execution Flow

1. The Gear Works editor loads `runtime.html` in an iframe.
2. The sandbox announces that its runtime has loaded.
3. The editor initializes a session using `GW_INIT` and a session token.
4. The sandbox validates the initialization message and responds with `GW_READY`.
5. When a project starts, the editor sends its source code and assets through `GW_RUN`.
6. The runtime transfers the canvas using `transferControlToOffscreen()`.
7. The runtime creates a dedicated Web Worker.
8. The worker initializes the project execution environment and loads the project executor.
9. Acorn validates the project's JavaScript source.
10. The project executes inside the worker.
11. The worker communicates with the runtime, which forwards relevant messages to the editor.
12. The runtime monitors project responsiveness and handles project termination.

### Component Relationships

```text
                 GEAR WORKS EDITOR
                         |
                         | postMessage
                         |
                  SANDBOX IFRAME
                    runtime.html
                         |
                     runtime.js
                         |
              +----------+----------+
              |                     |
        Input / Audio          Message Handling
              |
              | OffscreenCanvas
              |
         PROJECT WORKER
          projectWorker.js
              |
        projectExecutor.js
              |
       +------+------+ 
       |             |
    Acorn.js     Project Code
                  main.js
```

---

## Project Execution Environment

Projects execute in a dedicated Web Worker rather than directly inside the editor or sandbox's main thread.

The execution environment provides several predefined global variables and functions.

### `forever()`

The `forever()` function is the primary project loop.

It is called repeatedly while the project is running and is intended for animations, game logic, and continuously updated graphics.

```javascript
function forever() {
    // Code executed every frame.
}
```

### `draw`

The `draw` object provides access to the Canvas 2D rendering context, along with additional Gear Works functionality.

For example:

```javascript
draw.background("white");

draw.fillStyle = "red";
draw.fillRect(50, 50, 100, 100);
```

Images can be drawn using:

```javascript
draw.image("player.png", 100, 100);
```

Custom dimensions are also supported:

```javascript
draw.image("player.png", 100, 100, 64, 64);
```

The extended image method supports optional cropping arguments.

```javascript
draw.image(
    name,
    x,
    y,
    width,
    height,
    cropX,
    cropY,
    cropWidth,
    cropHeight
);
```

Standard Canvas 2D methods and properties are also available through `draw`.

### `gearWorks`

The `gearWorks` object provides functionality specific to the Gear Works platform.

| Method | Description |
|---|---|
| `gearWorks.log(message)` | Sends a message to the editor console. |
| `gearWorks.warn(message)` | Sends a warning to the editor console. |
| `gearWorks.error(message)` | Reports an error and terminates project execution. |
| `gearWorks.clear()` | Clears the editor console. |
| `gearWorks.url(name)` | Retrieves a supplied image or sound asset. |
| `gearWorks.playSound(name, repeat)` | Plays an audio asset, optionally repeating it. |
| `gearWorks.morph(...)` | Changes canvas dimensions and corner radii. |

Example:

```javascript
gearWorks.log("Hello, Gear Works!");
gearWorks.warn("This is a warning.");

const player = gearWorks.url("player.png");

gearWorks.playSound("music.mp3");
```

To loop audio:

```javascript
gearWorks.playSound("music.mp3", true);
```

### `mouse`

The `mouse` object provides the current mouse position and button state.

```javascript
mouse.x
mouse.y
```

Coordinates are relative to the logical canvas resolution.

### `keyboard`

The `keyboard` array contains the keys currently being held down.

For example:

```javascript
function forever() {
    if (keyboard.includes("ArrowUp")) {
        // Move upward.
    }

    if (keyboard.includes(" ")) {
        // Space bar is held.
    }
}
```

Keyboard state is updated as input events are received. When the browser window loses focus, the input state is cleared.

---

## Error Handling

The sandbox includes multiple mechanisms for identifying and reporting project errors.

### Syntax Validation

Before execution, project source code is parsed using Acorn.

If invalid JavaScript is detected, execution is prevented and an error is reported with its location in `main.js`.

For example:

```text
SyntaxError: Missing initializer in const declaration
in main.js at line 3, column 11
```

### Runtime Errors

The execution environment monitors for:

- Uncaught JavaScript exceptions.
- Unhandled promise rejections.
- Errors reported through `gearWorks.error()`.

When an error occurs, the worker reports it to the runtime and project execution is stopped.

Errors are reported with source locations whenever available.

### Watchdog Monitoring

The runtime monitors the project worker through periodic heartbeat messages.

If the worker stops responding for 15 seconds, the runtime assumes that the project has become unresponsive.

The worker is then terminated, and an error is reported to the editor.

This is particularly important when project code enters an infinite loop. A worker executing synchronous JavaScript cannot process incoming messages until that execution finishes, but it can still be terminated externally.

---

## Resource and Allocation Protection

The sandbox implements resource protections to reduce the risk of projects exhausting browser resources.

These protections are implemented inside the project execution environment.

### Allocation Budget

Instrumented project allocations are tracked against a maximum allocation budget.

When the budget is exceeded, execution reports an error:

```text
Project exceeded the maximum allocation budget.
```

### Memory Allocation Guards

The execution environment includes guards for several native allocation mechanisms, including:

- `ArrayBuffer`
- `SharedArrayBuffer`
- Typed arrays
- `DataView`

Allocation requests are accounted for before the corresponding native constructors are invoked.

### String Allocation Limits

String allocations are subject to length restrictions to prevent excessively large strings from consuming unreasonable amounts of memory.

### Image Allocation Limits

Image resources are tracked against a maximum cumulative pixel budget.

### Canvas Allocation Limits

OffscreenCanvas dimensions and allocations are validated before resizing.

Canvas dimensions are limited to 4096 pixels per side, with a cumulative canvas pixel budget.

### Important Limitations

These mechanisms are resource-protection measures, not a guarantee of complete memory isolation.

Browser-managed resources, implementation-specific allocations, and operations outside the instrumented execution environment may not be accounted for identically.

The sandbox should therefore be considered one layer of a broader defense-in-depth architecture.

---

## Communication Protocol

The sandbox communicates with the Gear Works editor using the browser's `postMessage` API.

Messages contain a message type and, when applicable, additional data.

### Editor to Sandbox

| Message | Purpose |
|---|---|
| `GW_INIT` | Initializes the sandbox session and provides a session token. |
| `GW_RUN` | Starts a project using its source code and assets. |
| `GW_STOP` | Stops the currently running project. |

### Sandbox to Editor

| Message | Purpose |
|---|---|
| `GW_RUNTIME_LOADED` | Announces that the runtime has loaded. |
| `GW_READY` | Confirms successful session initialization. |
| `GW_STARTED` | Confirms that project execution has started. |
| `GW_STOPPED` | Confirms that the project has stopped. |
| `GW_ERROR` | Reports an execution or runtime error. |
| `GW_CONSOLE` | Sends a console message. |
| `GW_CLEAR_CONSOLE` | Requests that the editor console be cleared. |

### Internal Worker Messages

The runtime and project worker also exchange internal messages, including:

- `GW_START`
- `GW_INPUT`
- `GW_PROJECT_STARTED`
- `GW_PROJECT_ERROR`
- `GW_HEARTBEAT`
- `GW_PLAY_SOUND`
- `GW_CANVAS_STYLE`
- `GW_DEBUG`

These messages are implementation details of the sandbox and are not intended as a public project API.

### Session Validation

The runtime validates incoming editor messages by checking:

- The message origin.
- The source window.
- Whether the session has been initialized.
- The session token.

After initialization, messages must contain the correct session token before they can control project execution.

This helps prevent unrelated windows or messages from interacting with an active sandbox session.

---

## Security Architecture

The Gear Works Sandbox is designed to separate user-created project execution from the main Gear Works editor.

Several mechanisms contribute to this separation.

### Separate Origin

The production sandbox is hosted on:

```text
https://sandbox.gearworks.org
```

The editor and sandbox use separate origins, helping isolate their browser security contexts.

### Web Workers

Project code executes in a dedicated Web Worker.

This keeps ordinary project execution away from the sandbox's main thread, allowing the runtime to continue handling messages, input, monitoring, and termination.

### OffscreenCanvas

The runtime transfers canvas control to the project worker using `transferControlToOffscreen()`.

This allows project graphics to be rendered without requiring project code to execute on the runtime's main thread.

### Content Security Policy

The sandbox defines a Content Security Policy in `runtime.html`.

The policy restricts resource access, including:

- Script and worker sources.
- Image and media sources.
- External network connections.
- Embedded objects and plugins.
- Document base URLs.
- Form submissions.

### Origin and Session Validation

The runtime checks the editor's origin and source window and requires a valid session token for initialized-session messages.

### Defense in Depth

No individual mechanism guarantees that arbitrary JavaScript is completely safe.

The sandbox combines execution separation, monitoring, termination, allocation controls, origin validation, and content restrictions to reduce the impact of problematic projects.

The security architecture should be understood as a collection of complementary protections rather than a guarantee against every possible browser or resource-exhaustion vulnerability.

---

## Development

The sandbox is a static browser application hosted through GitHub Pages.

### Requirements

- A modern browser with Web Worker support.
- `OffscreenCanvas` support.
- A local HTTP development server.
- The Gear Works editor for complete integration testing.

### Running Locally

Clone the repository:

```bash
git clone https://github.com/hiruevan/gearworks-sandbox.git
cd gearworks-sandbox
```

Start a local HTTP server:

```bash
python -m http.server 8001
```

Open:

```text
http://127.0.0.1:8001/runtime.html
```

The sandbox expects communication from the configured Gear Works editor origin.

For local integration testing, update the `EDITOR_ORIGIN` constant in `runtime.js` to match the local editor origin.

For example:

```javascript
const EDITOR_ORIGIN = "http://127.0.0.1:8000";
```

Restore the production origin before deploying:

```javascript
const EDITOR_ORIGIN = "https://gearworks.org";
```

The local editor and sandbox must use matching origin configuration for initialization and communication to succeed.

### Testing

The sandbox should be tested through the Gear Works editor.

Useful tests include:

- Normal project execution.
- Syntax errors and runtime exceptions.
- Keyboard and mouse input.
- Image and audio playback.
- Infinite loops and unresponsive projects.
- Excessive object and memory allocations.
- Oversized strings.
- Excessive image and canvas allocations.
- Attempts to interfere with the runtime.
- Attempts to access restricted browser resources.

Testing should verify not only that errors are detected, but also that the project worker is terminated and the editor remains usable.

---

## Deployment

The sandbox is deployed through GitHub Pages using a custom domain.

**Production URL:**

https://sandbox.gearworks.org

The repository's `CNAME` file configures the custom domain.

Changes to the production runtime should be tested locally before being pushed to the deployment branch.

The editor and sandbox must remain compatible with one another. Changes to the message protocol, session initialization, or project execution interface may require corresponding updates in the main Gear Works repository.

---

## Repository Structure

```text
gearworks-sandbox/
│
├── CNAME
├── LICENSE
├── README.md
│
├── runtime.html
├── runtime.css
├── runtime.js
│
├── projectWorker.js
├── projectExecutor.js
│
└── acorn.js
```

---

## Related Projects

The sandbox is part of the larger Gear Works project.

| Project | Description |
|---|---|
| [Gear Works](https://gearworks.org) | The educational programming platform. |
| [Gear Works Editor](https://gearworks.org/editor) | The main editor and project management environment. |
| [Gear Works Repository](https://github.com/hiruevan/gearworks) | The main editor and project management environment. |
| [Gear Works Sandbox](https://github.com/hiruevan/gearworks-sandbox) | The isolated project execution environment. |

---

## License

The Gear Works Sandbox is distributed under the **Gear Works License, Version 1.2.2**.

Copyright © 2026 Gear Works Team.

See [LICENSE](LICENSE) for the complete license terms.

Projects and other original materials created using Gear Works remain the property of their respective creators, subject to the terms of the license.

---

*Part of the Gear Works Project.*
