
/*
 * Gear Works Project Supervisor
 *
 * Trusted worker that manages an isolated project executor.
 * Never execute student JavaScript in this worker.
 */

// ========================================
// Configuration
// ========================================
importScripts("./acorn.js");

const GW_EXECUTOR_URL = "./projectExecutor.js";

const GW_PING_INTERVAL = 1000;
const GW_PONG_TIMEOUT = 5000;

const GW_ALLOCATION_LIMIT = 2_000_000;

const GW_MAX_IMAGE_ASSETS = 100;
const GW_MAX_SOUND_ASSETS = 100;
const GW_MAX_ASSET_BYTES = 8 * 1024 * 1024;
const GW_MAX_TOTAL_ASSET_BYTES = 32 * 1024 * 1024;

// ========================================
// State
// ========================================

let executor = null;

let apiPort = null;
let controlPort = null;

let running = false;
let projectFailed = false;

let pingInterval = null;

let lastPong = 0;
let lastHeartbeat = 0;

let frameRequest = null;
let frameRequestKind = null;
let frameLoopActive = false;
let frameInFlight = false;

const GW_FRAME_TIMEOUT_MS = 100;
let frameExecutionTimeout = null;

const GW_MESSAGE_LIMIT = 200;
const GW_MESSAGE_WINDOW_MS = 500;
const GW_MESSAGE_BURST_LIMIT = 500;

let gw_messageTimestamps = [];

let pendingDecodedImages = [];

// ========================================
// Runtime messaging
// ========================================

function gw_checkMessageRate() {
    const now = Date.now();

    // Remove timestamps outside the rolling window.
    gw_messageTimestamps = gw_messageTimestamps.filter(
        timestamp => now - timestamp < GW_MESSAGE_WINDOW_MS
    );

    // Reject excessive bursts.
    if (gw_messageTimestamps.length >= GW_MESSAGE_BURST_LIMIT) {
        return false;
    }

    gw_messageTimestamps.push(now);

    // Reject sustained excessive traffic.
    const recentMessages = gw_messageTimestamps.length;

    return recentMessages <= GW_MESSAGE_LIMIT;
}

function gw_send(type, data = {}) {
    self.postMessage({
        type,
        data
    });
}

// ========================================
// Project errors
// ========================================

function gw_formatProjectError(error) {
    const name = error?.name || "Error";
    const message = error?.message || String(error);
    const stack = String(error?.stack || "");

    const patterns = [
        /main\.js:(\d+):(\d+)/,
        /blob:[^\s)]+:(\d+):(\d+)/
    ];

    for (const pattern of patterns) {
        const match = stack.match(pattern);

        if (match) {
            return (
                name +
                ": " +
                message +
                " in main.js at line " +
                match[1] +
                ", column " +
                match[2]
            );
        }
    }

    return name + ": " + message;
}

function gw_failProject(error, line = null, column = null) {
    if (projectFailed) return;

    projectFailed = true;
    running = false;

    const errorMessage = error instanceof Error
        ? error.message
        : String(error);

    const location = Number.isInteger(line)
        ? ` in main.js at line ${line}, column ${Number.isInteger(column) ? column : 1}`
        : "";

    gw_send("GW_PROJECT_ERROR", {
        message: errorMessage + location
    });

    gw_closePendingDecodedImages();
    gw_destroyExecutor();
}

// ========================================
// Project validation
// ========================================

const GW_ALLOCATION_HELPER =
    "__GW_INTERNAL_ALLOCATION_CHARGE_7F3A91__";

function gw_getAllocationCost(node) {
    // Every allocation has a minimum cost of one unit.
    let cost = 1;

    if (node.type === "ArrayExpression") {
        // Account for the array and its element slots.
        cost += node.elements.length;
    }

    if (
        (node.type === "NewExpression" ||
         node.type === "CallExpression") &&
        node.callee &&
        node.callee.type === "Identifier" &&
        node.callee.name === "Array"
    ) {
        const argument = node.arguments[0];

        // Account for statically sized Array allocations.
        if (
            node.arguments.length === 1 &&
            argument &&
            argument.type === "Literal" &&
            typeof argument.value === "number" &&
            Number.isSafeInteger(argument.value) &&
            argument.value >= 0
        ) {
            cost += argument.value;
        }
    }

    return cost;
}

function gw_instrumentProject(source) {
    if (typeof source !== "string") {
        throw new TypeError("Project source must be a string.");
    }

    const ast = acorn.parse(source, {
        ecmaVersion: "latest",
        sourceType: "script",
        locations: true
    });

    const edits = [];

    function visit(node) {
        if (!node || typeof node.type !== "string") {
            return;
        }

        // Reserve the internal helper name. This prevents project code
        // from shadowing the identifier inserted by instrumentation.
        if (
            node.type === "Identifier" &&
            node.name === GW_ALLOCATION_HELPER
        ) {
            throw new SyntaxError(
                "Project uses a reserved internal identifier."
            );
        }

        if (
            node.type === "ObjectExpression" ||
            node.type === "ArrayExpression" ||
            node.type === "NewExpression" ||
            (
                node.type === "CallExpression" &&
                node.callee &&
                node.callee.type === "Identifier" &&
                node.callee.name === "Array"
            )
        ) {
            const cost = gw_getAllocationCost(node);

            edits.push({
                position: node.start,
                kind: "prefix",
                text: `(${GW_ALLOCATION_HELPER}(${cost}),`
            });

            edits.push({
                position: node.end,
                kind: "suffix",
                text: ")"
            });
        }

        // Walk the node's children recursively.
        for (const key of Object.keys(node)) {
            if (
                key === "start" ||
                key === "end" ||
                key === "loc" ||
                key === "range"
            ) {
                continue;
            }

            const value = node[key];

            if (Array.isArray(value)) {
                for (const child of value) {
                    if (child && typeof child.type === "string") {
                        visit(child);
                    }
                }
            } else if (value && typeof value.type === "string") {
                visit(value);
            }
        }
    }

    visit(ast);

    // Apply edits from right to left so earlier source positions
    // remain unchanged. At equal positions, apply prefixes first.
    edits.sort((a, b) => {
        if (a.position !== b.position) {
            return b.position - a.position;
        }

        if (a.kind === b.kind) {
            return 0;
        }

        return a.kind === "prefix" ? -1 : 1;
    });

    let instrumented = source;

    for (const edit of edits) {
        instrumented =
            instrumented.slice(0, edit.position) +
            edit.text +
            instrumented.slice(edit.position);
    }

    return instrumented;
}

function gw_validateAssets(assets) {
    if (!assets || typeof assets !== "object") {
        throw new Error("Invalid project assets.");
    }

    const images = Array.isArray(assets.images)
        ? assets.images
        : [];

    const sounds = Array.isArray(assets.sounds)
        ? assets.sounds
        : [];

    if (images.length > GW_MAX_IMAGE_ASSETS) {
        throw new Error("Project exceeds the image asset limit.");
    }

    if (sounds.length > GW_MAX_SOUND_ASSETS) {
        throw new Error("Project exceeds the sound asset limit.");
    }

    let totalBytes = 0;

    function validateAsset(asset, type) {
        if (
            !asset ||
            typeof asset.name !== "string" ||
            typeof asset.url !== "string"
        ) {
            throw new Error("Invalid " + type + " asset.");
        }

        // Data URLs are base64 encoded. Estimate their decoded size.
        const match = asset.url.match(
            /^data:[^,]*;base64,([A-Za-z0-9+/]*={0,2})$/
        );

        if (!match) {
            throw new Error(
                "Unsupported data format in " + type +
                " asset: " + asset.name
            );
        }

        const base64 = match[1];

        const bytes =
            Math.floor(base64.length * 3 / 4) -
            (base64.endsWith("==") ? 2 :
             base64.endsWith("=") ? 1 : 0);

        if (bytes > GW_MAX_ASSET_BYTES) {
            throw new Error(
                type + " asset exceeds the individual size limit: " +
                asset.name
            );
        }

        totalBytes += bytes;

        if (totalBytes > GW_MAX_TOTAL_ASSET_BYTES) {
            throw new Error(
                "Project exceeds the total asset size limit."
            );
        }
    }

    for (const asset of images) {
        validateAsset(asset, "Image");
    }

    for (const asset of sounds) {
        validateAsset(asset, "Sound");
    }
}

function gw_validateDecodedImages(assets, decodedImages) {
    if (!Array.isArray(decodedImages)) {
        throw new Error("Invalid decoded image collection.");
    }

    const svgAssets = (assets.images || []).filter(
        asset =>
            asset &&
            typeof asset.name === "string" &&
            asset.name.toLowerCase().endsWith(".svg")
    );

    if (decodedImages.length !== svgAssets.length) {
        throw new Error("SVG decoding results do not match project assets.");
    }

    const decodedNames = new Set();

    for (const item of decodedImages) {
        if (
            !item ||
            typeof item.name !== "string" ||
            !item.bitmap ||
            typeof item.bitmap.close !== "function"
        ) {
            throw new Error("Invalid decoded SVG image.");
        }

        if (decodedNames.has(item.name)) {
            throw new Error("Duplicate decoded SVG image: " + item.name);
        }

        decodedNames.add(item.name);

        const assetExists = svgAssets.some(
            asset => asset.name === item.name
        );

        if (!assetExists) {
            throw new Error("Unexpected decoded SVG image: " + item.name);
        }

        const bitmap = item.bitmap;

        if (
            !Number.isSafeInteger(bitmap.width) ||
            !Number.isSafeInteger(bitmap.height) ||
            bitmap.width <= 0 ||
            bitmap.height <= 0 ||
            bitmap.width > 4096 ||
            bitmap.height > 4096 ||
            bitmap.width * bitmap.height > 16_777_216
        ) {
            throw new Error(
                "Decoded SVG exceeds image dimension limits: " + item.name
            );
        }
    }
}

function gw_validateProject(source) {
    try {
        acorn.parse(source, {
            ecmaVersion: "latest",
            sourceType: "script",
            locations: true
        });

        return null;
    } catch (error) {
        if (error instanceof SyntaxError && error.loc) {
            return (
                error.message +
                " in main.js at line " +
                error.loc.line +
                ", column " +
                (error.loc.column + 1)
            );
        }

        return error.message;
    }
}

// ========================================
// Executor cleanup
// ========================================

function gw_clearSupervisorTimers() {
    if (pingInterval !== null) {
        clearInterval(pingInterval);
        pingInterval = null;
    }

    if (frameRequest !== null) {
        if (
            frameRequestKind === "raf" &&
            typeof self.cancelAnimationFrame === "function"
        ) {
            self.cancelAnimationFrame(frameRequest);
        } else {
            clearTimeout(frameRequest);
        }

        frameRequest = null;
        frameRequestKind = null;
    }

    if (frameExecutionTimeout !== null) {
        clearTimeout(frameExecutionTimeout);
        frameExecutionTimeout = null;
    }

    frameLoopActive = false;
    frameInFlight = false;
}

function gw_closePendingDecodedImages() {
    for (const item of pendingDecodedImages) {
        if (item && item.bitmap) {
            try {
                item.bitmap.close();
            } catch (_) {
                // Ignore already-closed or detached bitmaps.
            }
        }
    }

    pendingDecodedImages = [];
}

function gw_destroyExecutor() {
    gw_clearSupervisorTimers();

    if (apiPort) {
        apiPort.close();
        apiPort = null;
    }

    if (controlPort) {
        controlPort.close();
        controlPort = null;
    }

    if (executor) {
        executor.terminate();
        executor = null;
    }
}

// ========================================
// Executor communication
// ========================================

function gw_handleExecutorMessage(message) {
    if (!message || typeof message.type !== "string") {
        return;
    }

    if (!gw_checkMessageRate()) {
        gw_failProject(
            new Error(
                "The project sent too many messages. " +
                "It has been stopped to protect Gear Works."
            )
        );
        return;
    }

    const data = message.data;

    switch (message.type) {
        case "GW_CONSOLE":
            if (
                !data ||
                typeof data.message !== "string" ||
                data.message.length > 16384 ||
                !["log", "warn", "error"].includes(data.level)
            ) {
                return;
            }

            gw_send("GW_CONSOLE", {
                message: data.message,
                level: data.level
            });
            break;

        case "GW_CLEAR_CONSOLE":
            gw_send("GW_CLEAR_CONSOLE");
            break;

        case "GW_PLAY_SOUND":
            if (
                !data ||
                typeof data.name !== "string" ||
                typeof data.repeat !== "boolean"
            ) {
                return;
            }

            gw_send("GW_PLAY_SOUND", data);
            break;

        case "GW_CANVAS_STYLE":
            if (
                !data ||
                !Number.isInteger(data.width) ||
                !Number.isInteger(data.height) ||
                data.width < 1 ||
                data.width > 4096 ||
                data.height < 1 ||
                data.height > 4096
            ) {
                return;
            }

            gw_send("GW_CANVAS_STYLE", data);
            break;

        case "GW_PROJECT_STARTED":
            gw_startFrameLoop();
            gw_send("GW_PROJECT_STARTED");
            break;

        case "GW_PROJECT_ERROR":
            gw_failProject(
                new Error(
                    data && typeof data.message === "string"
                        ? data.message
                        : "Unknown project error."
                ),
                data && Number.isInteger(data.line)
                    ? data.line
                    : null,
                data && Number.isInteger(data.column)
                    ? data.column
                    : null
            );
            break;

        case "GW_FRAME_DONE":
            if (frameInFlight) {
                frameInFlight = false;

                if (frameExecutionTimeout !== null) {
                    clearTimeout(frameExecutionTimeout);
                    frameExecutionTimeout = null;
                }
            }
            break;

        // Ignore executor-generated heartbeats.
        // Only supervisor-generated heartbeats are trusted.
        case "GW_HEARTBEAT":
            break;
    }
}

// ========================================
// Executor health monitoring
// ========================================

function gw_startMonitoring() {
    lastPong = Date.now();
    lastHeartbeat = 0;

    pingInterval = setInterval(function () {
        if (!running || projectFailed) return;

        const now = Date.now();

        if (now - lastPong > GW_PONG_TIMEOUT) {
            gw_failProject(
                new Error(
                    "The project stopped responding. " +
                    "It may contain an infinite loop."
                )
            );

            return;
        }

        if (controlPort) {
            try {
                controlPort.postMessage({
                    type: "GW_PING"
                });
            } catch (error) {
                gw_failProject(
                    new Error(
                        "Unable to communicate with project executor."
                    )
                );

                return;
            }
        }

        // Report responsiveness to runtime.js.
        if (now - lastHeartbeat >= 1000) {
            lastHeartbeat = now;
            gw_send("GW_HEARTBEAT");
        }
    }, GW_PING_INTERVAL);
}

// ========================================
// Frame scheduling
// ========================================

function gw_scheduleFrame() {
    if (!running || projectFailed || !frameLoopActive) {
        return;
    }

    if (typeof self.requestAnimationFrame === "function") {
        try {
            frameRequestKind = "raf";
            frameRequest = self.requestAnimationFrame(
                gw_handleAnimationFrame
            );
            return;
        } catch (error) {
            // Fall back to a timer if native scheduling is unavailable.
        }
    }

    frameRequestKind = "timeout";
    frameRequest = setTimeout(
        gw_handleAnimationFrame,
        1000 / 60
    );
}

function gw_handleAnimationFrame() {
    frameRequest = null;
    frameRequestKind = null;

    if (!running || projectFailed || !frameLoopActive) {
        return;
    }

    if (!frameInFlight && apiPort) {
        frameInFlight = true;

        // Start the deadline before sending the frame.
        frameExecutionTimeout = setTimeout(() => {
            frameExecutionTimeout = null;

            if (!running || projectFailed || !frameInFlight) {
                return;
            }

            gw_failProject(
                new Error(
                    "Project exceeded the maximum frame execution time (" +
                    GW_FRAME_TIMEOUT_MS +
                    " ms)."
                )
            );
        }, GW_FRAME_TIMEOUT_MS);

        try {
            apiPort.postMessage({
                type: "GW_FRAME"
            });
        } catch (error) {
            frameInFlight = false;

            if (frameExecutionTimeout !== null) {
                clearTimeout(frameExecutionTimeout);
                frameExecutionTimeout = null;
            }

            gw_failProject(
                new Error("Unable to send frame to project executor.")
            );

            return;
        }
    }

    gw_scheduleFrame();
}

function gw_startFrameLoop() {
    frameLoopActive = true;
    frameInFlight = false;

    gw_scheduleFrame();
}

// ========================================
// Start executor
// ========================================

async function gw_startProject(data) {
    if (running || executor) {
        gw_stopProject();
    }

    gw_messageTimestamps = [];
    projectFailed = false;

    if (
        !data ||
        typeof data.source !== "string" ||
        !data.canvas ||
        !data.assets
    ) {
        throw new Error("Invalid project initialization.");
    }

    // Take ownership of the transferred SVG bitmaps.
    pendingDecodedImages = Array.isArray(data.decodedImages)
        ? data.decodedImages
        : [];

    /* Validate before creating the executor. */

    let instrumentedSource;

    try {
        instrumentedSource = gw_instrumentProject(data.source);
    } catch (error) {
        gw_failProject(error);
        return;
    }

    const syntaxError = gw_validateProject(data.source);

    if (syntaxError) {
        gw_failProject(new Error(syntaxError));
        return;
    }

    try {
        gw_validateAssets(data.assets);
    } catch (error) {
        gw_failProject(error);
        return;
    }

    try {
        gw_validateDecodedImages(
            data.assets,
            pendingDecodedImages
        );
    } catch (error) {
        gw_failProject(error);
        return;
    }

    /* Create the isolated project worker. */

    // Load both trusted scripts.
    const [executorResponse, libraryResponse] = await Promise.all([
        fetch(GW_EXECUTOR_URL),
        fetch("./gearworks-library.js")
    ]);

    if (!executorResponse.ok) {
        throw new Error("Unable to load project executor.");
    }

    if (!libraryResponse.ok) {
        throw new Error("Unable to load Gear Works library.");
    }

    const executorSource = await executorResponse.text();
    const librarySource = await libraryResponse.text();

    // Bundle the library before the executor.
    // The library exposes its factory before the executor tries to access it.
    const bundledSource = [
        "/* Gear Works library */",
        librarySource,
        "",
        "/* Gear Works isolated project executor */",
        executorSource
    ].join("\n");

    const executorBlob = new Blob(
        [bundledSource],
        {
            type: "text/javascript"
        }
    );

    const executorURL = URL.createObjectURL(executorBlob);

    try {
        executor = new Worker(executorURL);
    } finally {
        URL.revokeObjectURL(executorURL);
    }

    executor.onerror = function(event) {
        event.preventDefault();

        gw_failProject(
            new Error(
                event.message || "Project executor failed."
            )
        );
    };

    executor.onmessageerror = function() {
        gw_failProject(
            new Error(
                "Unable to receive executor initialization message."
            )
        );
    };

    // Create independent communication channels.
    const apiChannel = new MessageChannel();
    const controlChannel = new MessageChannel();

    apiPort = apiChannel.port1;
    controlPort = controlChannel.port1;

    // API channel.
    apiPort.addEventListener("message", function(event) {
        gw_handleExecutorMessage(event.data);
    });

    apiPort.addEventListener("messageerror", function() {
        gw_failProject(
            new Error("Invalid executor API message.")
        );
    });

    apiPort.start();

    // Private control channel.
    controlPort.addEventListener("message", function(event) {
        const message = event.data;

        if (message && message.type === "GW_PONG") {
            lastPong = Date.now();
        }
    });

    controlPort.addEventListener("messageerror", function() {
        gw_failProject(
            new Error("Invalid executor control message.")
        );
    });

    controlPort.start();

    running = true;

    const decodedImages = pendingDecodedImages;

    const transferList = [
        data.canvas,
        apiChannel.port2,
        controlChannel.port2,
        ...decodedImages.map(item => item.bitmap)
    ];

    executor.postMessage(
        {
            type: "GW_EXECUTOR_INIT",
            data: {
                source: instrumentedSource,
                assets: data.assets,
                decodedImages: decodedImages,
                canvas: data.canvas
            }
        },
        transferList
    );

    // Ownership has now moved to the executor.
    // Do not close these bitmaps in the supervisor.
    pendingDecodedImages = [];

    gw_startMonitoring();
}

// ========================================
// Input forwarding
// ========================================

function gw_sendInput(data) {
    if (!running || !apiPort || projectFailed) {
        return;
    }

    try {
        apiPort.postMessage({
            type: "GW_INPUT",
            data
        });
    } catch (error) {
        gw_failProject(
            new Error("Unable to send project input.")
        );
    }
}

// ========================================
// Stop project
// ========================================

function gw_stopProject() {
    running = false;
    projectFailed = false;

    gw_closePendingDecodedImages();
    gw_destroyExecutor();
}

// ========================================
// Runtime messages
// ========================================

self.addEventListener("message", async function (event) {
    const message = event.data;

    if (!message || typeof message.type !== "string") {
        return;
    }

    if (message.type === "GW_START") {
        try {
            await gw_startProject(message.data);
        } catch (error) {
            gw_failProject(error);
        }

        return;
    }

    if (message.type === "GW_INPUT") {
        gw_sendInput(message.data);
        return;
    }

    if (message.type === "GW_STOP") {
        gw_stopProject();
    }
});

// ========================================
// Supervisor error handling
// ========================================

self.addEventListener("error", function (event) {
    event.preventDefault();

    gw_failProject(
        event.error ||
        new Error(event.message || "Supervisor error.")
    );
});

self.addEventListener("unhandledrejection", function (event) {
    event.preventDefault();

    gw_failProject(
        event.reason instanceof Error
            ? event.reason
            : new Error(String(event.reason))
    );
});
