
/*
 * Gear Works Sandbox Runtime
 */

const EDITOR_ORIGIN = "https://gearworks.org";
//const EDITOR_ORIGIN = "http://127.0.0.1:8000";

const canvas = document.getElementById("cvs");

let sessionToken = null;
let initialized = false;

let projectWorker = null;
let projectRunning = false;

let watchdog = null;
let lastHeartbeat = 0;

let logicalWidth = 800;
let logicalHeight = 800;

const audioInstances = new Set();
const soundAssets = new Map();


/* Messaging */

function gw_send(type, data = {}) {
    if (!sessionToken) return;

    parent.postMessage({
        type: type,
        token: sessionToken,
        data: data
    }, EDITOR_ORIGIN);
}

function gw_sendConsole(message, level = "log") {
    gw_send("GW_CONSOLE", {
        message: String(message),
        level: level
    });
}



/* Audio */

// Resource limits
const GW_AUDIO_MAX_INSTANCES = 16;
const GW_AUDIO_MAX_LOOPING = 4;
const GW_AUDIO_MAX_PROJECT_REQUESTS = 100;

// Token bucket: 30 initial requests, replenished at 20 per second.
const GW_AUDIO_BUCKET_CAPACITY = 30;
const GW_AUDIO_REFILL_RATE = 20;

let gw_audioTokens = GW_AUDIO_BUCKET_CAPACITY;
let gw_audioLastRefill = Date.now();

let gw_audioProjectRequests = 0;
let gw_audioWarningTime = 0;

function gw_resetAudioLimits() {
    gw_audioTokens = GW_AUDIO_BUCKET_CAPACITY;
    gw_audioLastRefill = Date.now();
    gw_audioProjectRequests = 0;
    gw_audioWarningTime = 0;
}

function gw_audioWarning(message) {
    const now = Date.now();

    // Avoid flooding the console with limit warnings.
    if (now - gw_audioWarningTime < 2000) {
        return;
    }

    gw_audioWarningTime = now;
    gw_sendConsole(message, "warn");
}

function gw_consumeAudioToken() {
    const now = Date.now();
    const elapsed = Math.max(0, now - gw_audioLastRefill);

    gw_audioTokens = Math.min(
        GW_AUDIO_BUCKET_CAPACITY,
        gw_audioTokens + elapsed / 1000 * GW_AUDIO_REFILL_RATE
    );

    gw_audioLastRefill = now;

    if (gw_audioTokens < 1) {
        return false;
    }

    gw_audioTokens--;
    return true;
}

function gw_stopAudio() {
    for (const audio of audioInstances) {
        audio.pause();

        try {
            audio.currentTime = 0;
        } catch (error) {
            // Ignore media elements that cannot seek.
        }

        audio.removeAttribute("src");
        audio.load();
    }

    audioInstances.clear();
    gw_resetAudioLimits();
}

function gw_playSound(data) {
    if (
        !data ||
        typeof data.name !== "string" ||
        typeof data.repeat !== "boolean"
    ) {
        return;
    }

    const url = soundAssets.get(data.name);

    if (!url) {
        gw_sendConsole("Sound not found: " + data.name, "error");
        return;
    }

    // Limit total accepted requests during this project session.
    if (gw_audioProjectRequests >= GW_AUDIO_MAX_PROJECT_REQUESTS) {
        gw_audioWarning(
            "Audio request limit exceeded. Further playback requests are blocked."
        );
        return;
    }

    // Limit simultaneous playback.
    if (audioInstances.size >= GW_AUDIO_MAX_INSTANCES) {
        gw_audioWarning(
            "Maximum simultaneous audio playback limit reached."
        );
        return;
    }

    // Count currently playing looping sounds.
    if (data.repeat) {
        let loopingCount = 0;

        for (const instance of audioInstances) {
            if (instance.loop) {
                loopingCount++;
            }
        }

        if (loopingCount >= GW_AUDIO_MAX_LOOPING) {
            gw_audioWarning(
                "Maximum simultaneous looping sound limit reached."
            );
            return;
        }
    }

    // Enforce the playback request rate.
    if (!gw_consumeAudioToken()) {
        gw_audioWarning(
            "Audio playback rate limit exceeded."
        );
        return;
    }

    let audio;

    try {
        audio = new Audio(url);
        audio.loop = data.repeat;

        audioInstances.add(audio);
        gw_audioProjectRequests++;

        audio.addEventListener("ended", function() {
            audioInstances.delete(audio);
        }, { once: true });

        audio.addEventListener("error", function() {
            audioInstances.delete(audio);

            gw_sendConsole(
                "Unable to play sound: " + data.name,
                "error"
            );
        }, { once: true });

        audio.play().catch(function(error) {
            audioInstances.delete(audio);
            audio.pause();

            gw_sendConsole(
                "Audio playback failed: " + error.message,
                "warn"
            );
        });

    } catch (error) {
        if (audio) {
            audioInstances.delete(audio);
            audio.pause();
        }

        gw_sendConsole(
            "Unable to initialize audio: " + error.message,
            "warn"
        );
    }
}


/* Project lifecycle */

function gw_stopWorker(sendStopped = true) {
    projectRunning = false;

    if (watchdog !== null) {
        clearInterval(watchdog);
        watchdog = null;
    }

    if (projectWorker) {
        projectWorker.terminate();
        projectWorker = null;
    }

    gw_stopAudio();
    soundAssets.clear();

    if (sendStopped) {
        gw_send("GW_STOPPED");
    }
}

function gw_startWorker(data) {
    if (
        !data ||
        typeof data.source !== "string" ||
        !data.assets
    ) {
        gw_send("GW_ERROR", {
            message: "Invalid project data."
        });
        return;
    }

    gw_stopWorker(false);

    if (typeof canvas.transferControlToOffscreen !== "function") {
        gw_send("GW_ERROR", {
            message: "This browser does not support OffscreenCanvas."
        });
        return;
    }

    try {
        for (const sound of data.assets.sounds || []) {
            soundAssets.set(sound.name, sound.url);
        }

        const offscreen = canvas.transferControlToOffscreen();

        projectWorker = new Worker("./projectWorker.js");

        projectWorker.onmessage = function(event) {
            gw_handleWorkerMessage(event.data);
        };

        projectWorker.onerror = function(event) {
            gw_send("GW_ERROR", {
                message: event.message || "Worker execution failed."
            });

            gw_stopWorker(false);
        };

        projectWorker.onmessageerror = function() {
            gw_send("GW_ERROR", {
                message: "Unable to receive a message from the project."
            });

            gw_stopWorker(false);
        };

        projectRunning = true;
        lastHeartbeat = Date.now();

        projectWorker.postMessage({
            type: "GW_START",
            data: {
                source: data.source,
                assets: data.assets,
                canvas: offscreen
            }
        }, [offscreen]);

        /*
         * A Worker can be terminated even if it is stuck executing
         * synchronous JavaScript. If it stops sending heartbeats,
         * this watchdog terminates it.
         */
        watchdog = setInterval(function() {
            if (!projectRunning) return;

            if (Date.now() - lastHeartbeat > 15000) {
                gw_send("GW_ERROR", {
                    message:
                        "Your project stopped responding. " +
                        "It may contain an infinite loop."
                });

                gw_stopWorker(false);
            }
        }, 1000);

    } catch (error) {
        gw_send("GW_ERROR", {
            message: error.message || String(error)
        });

        gw_stopWorker(false);
    }
}


/* Worker messages */

function gw_handleWorkerMessage(message) {
    if (!message || typeof message.type !== "string") {
        return;
    }

    const data = message.data || {};

    switch (message.type) {
        case "GW_DEBUG":
            console.debug(
                `[Gear Works Sandbox] ${data.fps} FPS (${data.elapsed}ms)`
            );
            break;

        case "GW_CONSOLE":
            gw_sendConsole(data.message, data.level);
            break;

        case "GW_CLEAR_CONSOLE":
            gw_send("GW_CLEAR_CONSOLE");
            break;

        case "GW_PLAY_SOUND":
            gw_playSound(data);
            break;

        case "GW_CANVAS_STYLE":
            if (
                Number.isInteger(data.width) &&
                Number.isInteger(data.height)
            ) {
                logicalWidth = data.width;
                logicalHeight = data.height;
            }

            if (Array.isArray(data.radii)) {
                const [main, topRight, bottomLeft, bottomRight] =
                    data.radii;

                if (main !== null && topRight !== null) {
                    canvas.style.borderTopLeftRadius = main + "%";
                    canvas.style.borderTopRightRadius = topRight + "%";
                    canvas.style.borderBottomLeftRadius = bottomLeft + "%";
                    canvas.style.borderBottomRightRadius = bottomRight + "%";
                } else if (main !== null) {
                    canvas.style.borderRadius = main + "%";
                }
            }

            break;

        case "GW_HEARTBEAT":
            lastHeartbeat = Date.now();
            break;

        case "GW_PROJECT_STARTED":
            gw_send("GW_STARTED");
            break;

        case "GW_PROJECT_ERROR":
            gw_send("GW_ERROR", {
                message: data.message || "Unknown project error."
            });

            gw_stopWorker(false);
            break;
    }
}


/* Input */

function gw_sendInput(data) {
    if (!projectWorker || !projectRunning) return;

    projectWorker.postMessage({
        type: "GW_INPUT",
        data: data
    });
}

window.addEventListener("mousemove", function(event) {
    const rect = canvas.getBoundingClientRect();

    const x = Math.floor(
        ((event.clientX - rect.left) / rect.width) * logicalWidth
    );

    const y = Math.floor(
        ((event.clientY - rect.top) / rect.height) * logicalHeight
    );

    gw_sendInput({
        type: "mouse",
        x: Math.max(0, Math.min(logicalWidth, x)),
        y: Math.max(0, Math.min(logicalHeight, y))
    });
});

window.addEventListener("keydown", function(event) {
    gw_sendInput({
        type: "keydown",
        key: event.key
    });
});

window.addEventListener("keyup", function(event) {
    gw_sendInput({
        type: "keyup",
        key: event.key
    });
});

window.addEventListener("pointerdown", function() {
    gw_sendInput({
        type: "click",
        isDown: true
    }),
    canvas.focus();
});

window.addEventListener("pointerup", function() {
    gw_sendInput({
        type: "click",
        isDown: false
    });
});

window.addEventListener("blur", function() {
    gw_sendInput({
        type: "clear"
    });
});


/* Parent communication */

window.addEventListener("message", function(event) {
    if (event.origin !== EDITOR_ORIGIN) return;
    if (event.source !== parent) return;

    const message = event.data;

    if (
        !message ||
        typeof message.type !== "string"
    ) {
        return;
    }

    if (message.type === "GW_INIT") {
        if (initialized) return;

        if (
            typeof message.token !== "string" ||
            message.token.length < 32 ||
            message.token.length > 256
        ) {
            return;
        }

        sessionToken = message.token;
        initialized = true;

        gw_send("GW_READY");
        return;
    }

    if (!initialized || message.token !== sessionToken) {
        return;
    }

    if (message.type === "GW_RUN") {
        gw_startWorker(message.data);
    }

    if (message.type === "GW_STOP") {
        gw_stopWorker();
    }
});


/* Announce runtime availability */

parent.postMessage({
    type: "GW_RUNTIME_LOADED"
}, EDITOR_ORIGIN);
