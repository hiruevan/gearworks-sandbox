# Gear Works Sandbox

**The isolated project execution environment for Gear Works.**

The Gear Works Sandbox is a browser-based JavaScript execution environment designed to run projects created in the [Gear Works Editor](https://gearworks.org/editor).

It provides a dedicated runtime for executing user-created projects, rendering graphics, processing input, playing audio, and communicating with the Gear Works editor.

**Production URL:** https://sandbox.gearworks.org  
**Repository:** https://github.com/hiruevan/gearworks-sandbox  
**Main Project:** https://github.com/hiruevan/gearworks

---

## Overview

The sandbox is responsible for executing Gear Works projects independently of the main editor.

Rather than executing user-created JavaScript directly inside the editor, Gear Works loads the sandbox in a separate frame. The sandbox then creates a dedicated Web Worker to execute the project.

This separation helps protect the editor from project execution errors, unresponsive code, and other problems that might otherwise interfere with the editing environment.

The sandbox also provides a simplified programming interface that allows projects to interact with the canvas, keyboard, mouse, and project assets.

### Main Features

- **Isolated execution:** Projects execute in a dedicated Web Worker.
- **Canvas rendering:** Projects draw graphics using the HTML Canvas 2D API.
- **Input handling:** Mouse and keyboard input are passed to running projects.
- **Asset management:** Images and sounds are loaded and made available to projects.
- **Audio playback:** Projects can play sounds and loop audio.
- **Error reporting:** Syntax errors, runtime errors, and unresponsive projects are reported to the editor.
- **Execution monitoring:** A heartbeat system monitors project responsiveness.
- **Restricted environment:** Content Security Policy restrictions limit the sandbox's access to external resources.

---

## Architecture

The sandbox consists of three primary components.

| File | Responsibility |
|---|---|
| `runtime.html` | Entry point for the sandbox environment. |
| `runtime.js` | Handles communication with the editor, input, audio, and project lifecycle. |
| `projectWorker.js` | Creates and manages the environment in which projects execute. |
| `gearworks-library.js` | Provides the Gear Works programming API. |
| `acorn.js` | JavaScript parser used to validate project syntax. |
| `runtime.css` | Styles the sandbox canvas. |

### Execution Flow

The project execution process follows this general sequence:

1. The Gear Works editor loads `runtime.html` in an iframe.
2. The sandbox announces that its runtime has loaded.
3. The editor initializes a session using `GW_INIT` and a session token.
4. The sandbox validates the session and responds with `GW_READY`.
5. When a project is started, the editor sends its source code and assets using `GW_RUN`.
6. The sandbox creates a Web Worker and transfers control of the canvas using `OffscreenCanvas`.
7. The worker loads the Gear Works library and validates the project using Acorn.
8. The project executes inside the worker.
9. The worker communicates with the runtime, which forwards relevant messages to the editor.
10. The runtime monitors execution and handles project termination.

### Component Relationships

```text
                 GEAR WORKS EDITOR
                         |
                         | postMessage
                         |
                 SANDBOX RUNTIME
                    runtime.html
                    runtime.js
                         |
              +----------+----------+
              |                     |
        Canvas / Input          Audio / Messages
              |
              | GW_START
              |
          PROJECT WORKER
          projectWorker.js
              |
         +----+----+
         |         |
    Acorn.js   Gear Works
               Library
                   |
              Project Code
               main.js
```

---

## Project Programming API

Projects execute with several predefined global variables and functions.

### `forever()`

The `forever()` function is the primary project loop.

It is called repeatedly using `requestAnimationFrame` while the project is running.

```javascript
function forever() {
    // Code executed every frame.
}
```

Use this function for animations, game logic, and continuously updated graphics.

### `draw`

`draw` provides access to the Canvas 2D rendering context.

It supports the standard Canvas 2D API, along with additional Gear Works functions.

**Background**

```javascript
draw.background("white");
```

Fills the entire canvas with the specified color.

**Images**

```javascript
draw.image("player.png", 100, 100);
```

Images can also be drawn with custom dimensions:

```javascript
draw.image("player.png", 100, 100, 64, 64);
```

The complete method signature is:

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

The dimensions and cropping arguments are optional.

**Native Canvas Methods**

Because `draw` is the Canvas 2D rendering context, standard methods and properties are also available.

For example:

```javascript
draw.fillStyle = "red";
draw.fillRect(50, 50, 100, 100);

draw.strokeStyle = "black";
draw.strokeRect(50, 50, 100, 100);
```

### `gearWorks`

The `gearWorks` object provides additional functionality specific to Gear Works.

| Method | Description |
|---|---|
| `gearWorks.log(message)` | Sends a message to the editor console. |
| `gearWorks.warn(message)` | Sends a warning to the editor console. |
| `gearWorks.error(message)` | Reports an error and terminates project execution. |
| `gearWorks.clear()` | Clears the editor console. |
| `gearWorks.url(name)` | Retrieves an image or sound asset. |
| `gearWorks.playSound(name, repeat)` | Plays a sound, optionally looping it. |
| `gearWorks.morph(...)` | Changes the canvas resolution and optionally its corner radii. |

**Logging**

```javascript
gearWorks.log("Hello, Gear Works!");
gearWorks.warn("This is a warning.");
```

**Asset Retrieval**

```javascript
const player = gearWorks.url("player.png");
```

The method returns the corresponding image or sound asset.

**Sound Playback**

```javascript
gearWorks.playSound("music.mp3");
```

To loop a sound:

```javascript
gearWorks.playSound("music.mp3", true);
```

**Canvas Configuration**

```javascript
gearWorks.morph(800);
```

Changes the canvas resolution to 800 × 800 pixels.

The complete method signature is:

```javascript
gearWorks.morph(
    resolution,
    mainRadius,
    topRightRadius,
    bottomLeftRadius,
    bottomRightRadius
);
```

The resolution must be an integer between 1 and 4096.

Corner radii are optional and expressed as percentages.

### `mouse`

The `mouse` object contains the current mouse position relative to the logical canvas resolution.

```javascript
mouse.x
mouse.y
```

Both coordinates are updated as mouse movement is received.

### `keyboard`

The `keyboard` array contains the keys currently being held down.

For example:

```javascript
function forever() {
    if (keyboard.includes("ArrowUp")) {
        // Move upward.
    }

    if (keyboard.includes(" ")) {
        // Space bar is pressed.
    }
}
```

Keyboard entries are removed when the corresponding key is released.

When the browser window loses focus, the keyboard state is cleared.

---

## Communication Protocol

The sandbox communicates with the Gear Works editor using the browser's `postMessage` API.

Messages contain a message type and, when applicable, additional data.

### Editor to Sandbox

| Message | Purpose |
|---|---|
| `GW_INIT` | Initializes the sandbox session and provides a session token. |
| `GW_RUN` | Starts a project using the supplied source code and assets. |
| `GW_STOP` | Stops the currently running project. |

### Sandbox to Editor

| Message | Purpose |
|---|---|
| `GW_RUNTIME_LOADED` | Announces that the runtime has loaded. |
| `GW_READY` | Confirms that the sandbox session has been initialized. |
| `GW_STARTED` | Confirms that project execution has started. |
| `GW_STOPPED` | Confirms that the project has stopped. |
| `GW_ERROR` | Reports an execution or runtime error. |
| `GW_CONSOLE` | Sends a console message. |
| `GW_CLEAR_CONSOLE` | Requests that the editor console be cleared. |

The runtime also uses internal messages to communicate with the project worker.

These include `GW_START`, `GW_INPUT`, `GW_PROJECT_STARTED`, `GW_PROJECT_ERROR`, `GW_HEARTBEAT`, `GW_PLAY_SOUND`, and `GW_CANVAS_STYLE`.

### Session Security

The runtime validates incoming messages by checking:

- The message origin.
- The source window.
- The session initialization state.
- The session token.

Messages requiring an initialized session must contain the correct session token.

This prevents unrelated windows and messages from interacting with an initialized sandbox session.

---

## Error Handling and Execution Monitoring

The sandbox includes several mechanisms for detecting and handling project errors.

### Syntax Validation

Before project execution, Acorn parses the project source code.

If a syntax error is detected, execution is prevented and the error is reported with its location in `main.js`.

For example:

```text
SyntaxError: Missing initializer in const declaration
in main.js at line 3, column 11
```

### Runtime Errors

The worker monitors for:

- Uncaught JavaScript errors.
- Unhandled promise rejections.
- Errors reported through `gearWorks.error()`.

When a project fails, the worker reports the error and stops execution.

### Watchdog

The runtime maintains a heartbeat system to monitor the project worker.

The worker periodically sends `GW_HEARTBEAT` messages while executing.

If no heartbeat is received for 15 seconds, the runtime assumes that the project has stopped responding.

The worker is then terminated, and the editor receives an error explaining that the project may contain an infinite loop.

This is particularly important because a worker executing synchronous JavaScript cannot process incoming stop messages until that execution finishes.

---

## Security

The sandbox is designed to separate user-created project execution from the main Gear Works editor.

Several mechanisms contribute to this separation:

### Web Workers

Project code executes inside a dedicated Web Worker rather than the main runtime thread.

This prevents ordinary project execution from directly blocking the sandbox's interface and message handling.

### OffscreenCanvas

The canvas is transferred to the project worker using `transferControlToOffscreen()`.

This allows the worker to render graphics without requiring the project to execute on the main thread.

### Content Security Policy

`runtime.html` defines a Content Security Policy that restricts which resources the sandbox can load.

The current policy:

- Disables resources by default.
- Restricts scripts and workers to the sandbox's own resources and Blob URLs.
- Restricts images and media to Blob and data URLs.
- Disables external network connections through `connect-src`.
- Disables plugins and embedded objects.
- Restricts document base URLs and form submissions.

---

## Deployment

The sandbox is hosted through GitHub Pages and uses a custom domain.

The repository contains a `CNAME` file configured for:

```text
sandbox.gearworks.org
```

### Repository Structure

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
├── gearworks-library.js
│
└── acorn.js
```

## Licensing

The Gear Works Sandbox is distributed under the **Gear Works License, Version 1.2.2**.

Copyright © 2026 Gear Works Team.

See [`LICENSE`](LICENSE) for the complete license terms.

Projects and other original materials created using Gear Works remain the property of their respective creators, subject to the terms of the license.

---

**Part of the Gear Works Project**

[Gear Works](https://gearworks.org) · [Main Repository](https://github.com/hiruevan/gearworks) · [Sandbox Repository](https://github.com/hiruevan/gearworks-sandbox)