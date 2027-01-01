(function () {
    "use strict";

    function createGearWorksLibrary(dependencies) {

        const {
            send,
            fail,
            canvas,
            imageAssets,
            soundAssets,
            findAsset
        } = dependencies;

        // ========================================
        // Library globals
        // ========================================

        const mouse = {
            x: 0,
            y: 0,
            isDown: false
        };

        const keyboard = [];

        self.forever = function () {};
        self.draw = null;
        self.gearWorks = null;
        self.mouse = mouse;
        self.keyboard = keyboard;

        // ========================================
        // initialization
        // ========================================

        // ----------------------------------------
        // Drawing
        // ----------------------------------------

        function initializeDrawing() {
            const ctx = canvas.getContext("2d");

            if (!ctx) {
                throw new Error(
                    "Unable to initialize the canvas."
                );
            }

            const draw = ctx;
            self.draw = draw;

            draw.background = function (color) {
                const previousColor = this.fillStyle;

                this.fillStyle = color;
                this.fillRect(
                    0,
                    0,
                    canvas.width,
                    canvas.height
                );

                this.fillStyle = previousColor;
            };

            draw.image = function (
                pUrl,
                x,
                y,
                h = null,
                w = null,
                c = null,
                d = null,
                e = null,
                f = null
            ) {
                let image = pUrl;

                if (typeof pUrl === "string") {
                    const name = findAsset(imageAssets, pUrl);

                    if (name === null) {
                        throw new Error(
                            "Image not found: " + pUrl
                        );
                    }

                    image = imageAssets.get(name);
                }

                if (!image) {
                    throw new Error("Image unavailable.");
                }

                if (h === null && w === null) {
                    this.drawImage(image, x, y);
                } else if (
                    c === null &&
                    d === null &&
                    e === null &&
                    f === null
                ) {
                    this.drawImage(image, x, y, h, w);
                } else {
                    this.drawImage(
                        image,
                        x, y, h, w, c, d, e, f
                    );
                }
            };

            return ctx;
        }

        // ----------------------------------------
        // Gear Works API
        // ----------------------------------------

        function gw_formatGearWorksLog(message) {
            let formattedMessage;

            try {
                if (typeof message === "string") {
                    formattedMessage = message;
                } else if (message === undefined) {
                    formattedMessage = "undefined";
                } else if (message === null) {
                    formattedMessage = "null";
                } else if (typeof message === "object") {
                    formattedMessage = JSON.stringify(message, null, 2);

                    if (formattedMessage === undefined) {
                        formattedMessage = String(message);
                    }
                } else {
                    formattedMessage = String(message);
                }
            } catch (error) {
                formattedMessage = "[Unable to display value]";
            }

            return formattedMessage;
        }

        function log(message, level = "log") {
            let output;

            try {
                output = typeof message === "string"
                    ? message
                    : JSON.stringify(message);
            } catch (error) {
                output = String(message);
            }

            send("GW_CONSOLE", {
                message: output,
                level
            });
        }

        function initializeGearWorks() {
            const gearWorks = {
                log(message) {
                    log(gw_formatGearWorksLog(message));
                },

                warn(message) {
                    log(gw_formatGearWorksLog(message), "warn");
                },

                error(message) {
                    let text = gw_formatGearWorksLog(message);
                    const error = text instanceof Error
                        ? text
                        : new Error(String(text));

                    fail(error);
                    throw error;
                },

                clear() {
                    send("GW_CLEAR_CONSOLE");
                },

                url(url) {
                    const imageName = findAsset(imageAssets, url);

                    if (imageName !== null) {
                        return imageAssets.get(imageName);
                    }

                    const soundName = findAsset(soundAssets, url);

                    if (soundName !== null) {
                        return soundAssets.get(soundName);
                    }

                    throw new Error(
                        "Asset not found: " + url
                    );
                },

                playSound(name, repeat = false) {
                    if (typeof name !== "string" || name.length === 0) {
                        throw new TypeError("Invalid sound name.");
                    }

                    const soundName = findAsset(soundAssets, name);

                    if (soundName === null) {
                        throw new Error("Sound not found: " + name);
                    }

                    send("GW_PLAY_SOUND", {
                        name: soundName,
                        repeat: Boolean(repeat)
                    });
                },

                morph(
                    resolution = 800,
                    mainRem = null,
                    trRem = null,
                    blRem = null,
                    brRem = null
                ) {
                    resolution = Number(resolution);

                    if (
                        !Number.isInteger(resolution) ||
                        resolution < 1 ||
                        resolution > 4096
                    ) {
                        throw new Error("Invalid canvas resolution.");
                    }

                    canvas.width = resolution;
                    canvas.height = resolution;

                    send("GW_CANVAS_STYLE", {
                        width: resolution,
                        height: resolution,
                        radii: [
                            mainRem,
                            trRem,
                            blRem,
                            brRem
                        ]
                    });
                }
            };

            self.gearWorks = gearWorks;
        }

        // ----------------------------------------
        // Input
        // ----------------------------------------

        function updateInput(data) {
            if (!data || typeof data.type !== "string") {
                return;
            }

            if (data.type === "mouse") {
                mouse.x = data.x;
                mouse.y = data.y;
            }

            if (data.type == "click") {
                mouse.isDown = data.isDown;
            }

            if (data.type === "keydown") {
                if (!keyboard.includes(data.key)) {
                    keyboard.push(data.key);
                }
            }

            if (data.type === "keyup") {
                const index = keyboard.indexOf(data.key);

                if (index !== -1) {
                    keyboard.splice(index, 1);
                }
            }

            if (data.type === "clear") {
                keyboard.length = 0;
            }
        }

        // ========================================
        // Public Library Interface
        // ========================================

        return Object.freeze({
            initializeDrawing,
            initializeGearWorks,
            updateInput,

            get mouse() {
                return mouse;
            },

            get keyboard() {
                return keyboard;
            }
        });
    }

    // Temporarily expose the factory to the executor.
    Object.defineProperty(self, "__GW_LIBRARY_FACTORY__", {
        value: createGearWorksLibrary,
        writable: false,
        configurable: true,
        enumerable: false
    });

})();