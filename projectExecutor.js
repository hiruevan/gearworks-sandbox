
/*
 * Gear Works Project Executor
 *
 * Runs untrusted student JavaScript.
 * This worker must never contain trusted supervisor logic.
 */

(function () {
    "use strict";

    // ========================================
    // Globals
    // ========================================

    let apiPort = null;
    let controlPort = null;

    let apiPost = null;
    let controlPost = null;

    let running = false;
    let projectFailed = false;

    let canvas = null;
    let ctx = null;

    const imageAssets = new Map();
    const soundAssets = new Map();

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
    // Allocation Budget
    // ========================================

    const GW_ALLOCATION_LIMIT = 2_000_000;

    let gw_allocationUsed = 0;

    function gw_chargeAllocation(units) {
        if (
            !Number.isSafeInteger(units) ||
            units < 1
        ) {
            throw new RangeError(
                "Invalid project allocation request."
            );
        }

        gw_allocationUsed += units;

        if (gw_allocationUsed > GW_ALLOCATION_LIMIT) {
            throw new RangeError(
                "Project exceeded the maximum allocation budget."
            );
        }
    }

    // Expose the protected accounting function to instrumented code.
    Object.defineProperty(self, "__GW_INTERNAL_ALLOCATION_CHARGE_7F3A91__", {
        value: gw_chargeAllocation,
        writable: false,
        configurable: false,
        enumerable: false
    });

    // ========================================
    // Native Memory Allocation Guards
    // ========================================

    function gw_getAllocationUnits(byteLength) {
        if (
            !Number.isSafeInteger(byteLength) ||
            byteLength < 0
        ) {
            throw new RangeError(
                "Invalid memory allocation size."
            );
        }

        // One accounting unit represents approximately eight bytes.
        return Math.max(1, Math.ceil(byteLength / 8));
    }

    function gw_getTypedArrayLength(value) {
        if (typeof value === "number") {
            if (
                !Number.isSafeInteger(value) ||
                value < 0
            ) {
                throw new RangeError(
                    "Invalid typed array length."
                );
            }

            return value;
        }

        if (ArrayBuffer.isView(value)) {
            return value.length ?? 0;
        }

        if (Array.isArray(value) || typeof value === "string") {
            return value.length;
        }

        if (value && typeof value === "object") {
            const length = value.length;

            if (
                Number.isSafeInteger(length) &&
                length >= 0
            ) {
                return length;
            }
        }

        throw new RangeError(
            "Cannot safely determine the size of this typed array allocation."
        );
    }

    function gw_guardConstructor(name, getCost) {
        const NativeConstructor = self[name];

        if (typeof NativeConstructor !== "function") {
            return;
        }

        const GuardedConstructor = new Proxy(NativeConstructor, {
            construct(target, args, newTarget) {
                const cost = getCost(target, args);

                gw_chargeAllocation(cost);

                return Reflect.construct(
                    target,
                    args,
                    newTarget
                );
            }
        });

        Object.defineProperty(self, name, {
            value: GuardedConstructor,
            writable: false,
            configurable: false,
            enumerable: false
        });
    }

    // ----------------------------------------
    // ArrayBuffer
    // ----------------------------------------

    gw_guardConstructor("ArrayBuffer", (target, args) => {
        const byteLength = args[0];

        let reservedLength = byteLength;

        // Account for the maximum reserved size of resizable buffers.
        if (
            args[1] &&
            typeof args[1] === "object" &&
            Number.isSafeInteger(args[1].maxByteLength)
        ) {
            reservedLength = Math.max(
                byteLength,
                args[1].maxByteLength
            );
        }

        return gw_getAllocationUnits(reservedLength);
    });

    // ----------------------------------------
    // SharedArrayBuffer
    // ----------------------------------------

    gw_guardConstructor("SharedArrayBuffer", (target, args) => {
        const byteLength = args[0];

        let reservedLength = byteLength;

        if (
            args[1] &&
            typeof args[1] === "object" &&
            Number.isSafeInteger(args[1].maxByteLength)
        ) {
            reservedLength = Math.max(
                byteLength,
                args[1].maxByteLength
            );
        }

        return gw_getAllocationUnits(reservedLength);
    });

    // ----------------------------------------
    // Typed Arrays
    // ----------------------------------------

    const GW_TYPED_ARRAYS = [
        "Int8Array",
        "Uint8Array",
        "Uint8ClampedArray",
        "Int16Array",
        "Uint16Array",
        "Int32Array",
        "Uint32Array",
        "Float32Array",
        "Float64Array",
        "BigInt64Array",
        "BigUint64Array"
    ];

    for (const name of GW_TYPED_ARRAYS) {
        gw_guardConstructor(name, (target, args) => {
            const source = args[0];

            // Constructing a view over an existing buffer does not
            // allocate a new backing buffer.
            if (
                source instanceof ArrayBuffer ||
                (
                    typeof SharedArrayBuffer !== "undefined" &&
                    source instanceof SharedArrayBuffer
                )
            ) {
                return 1;
            }

            const length = gw_getTypedArrayLength(source);
            const bytes = length * target.BYTES_PER_ELEMENT;

            if (!Number.isSafeInteger(bytes)) {
                throw new RangeError(
                    "Typed array allocation is too large."
                );
            }

            return gw_getAllocationUnits(bytes);
        });
    }

    // ----------------------------------------
    // DataView
    // ----------------------------------------

    gw_guardConstructor("DataView", () => {
        // DataView creates a view, not a new backing buffer.
        return 1;
    });

    // ========================================
    // String Allocation Guards
    // ========================================

    const GW_MAX_STRING_LENGTH = 1_000_000;

    function gw_chargeStringAllocation(length) {
        if (
            !Number.isSafeInteger(length) ||
            length < 0 ||
            length > GW_MAX_STRING_LENGTH
        ) {
            throw new RangeError(
                "Project exceeded the maximum string length."
            );
        }

        // JavaScript strings use approximately two bytes per UTF-16 code unit.
        gw_chargeAllocation(
            Math.max(1, Math.ceil((length * 2) / 8))
        );
    }

    function gw_guardStringMethod(name, calculateLength) {
        const original = String.prototype[name];

        if (typeof original !== "function") {
            return;
        }

        Object.defineProperty(String.prototype, name, {
            value: function (...args) {
                const length = calculateLength(
                    String(this),
                    args
                );

                gw_chargeStringAllocation(length);

                return Reflect.apply(original, this, args);
            },
            writable: false,
            configurable: false
        });
    }

    // ----------------------------------------
    // repeat()
    // ----------------------------------------

    gw_guardStringMethod("repeat", (source, args) => {
        const count = Number(args[0]);

        if (
            !Number.isFinite(count) ||
            count < 0 ||
            !Number.isInteger(count)
        ) {
            // Let the native method produce its normal error.
            return 0;
        }

        if (source.length === 0 || count === 0) {
            return 0;
        }

        const length = source.length * count;

        if (!Number.isSafeInteger(length)) {
            throw new RangeError(
                "Project exceeded the maximum string length."
            );
        }

        return length;
    });

    // ----------------------------------------
    // padEnd() and padStart()
    // ----------------------------------------

    function gw_getPaddingLength(source, args) {
        const requestedLength = Number(args[0]);

        if (!Number.isFinite(requestedLength)) {
            return source.length;
        }

        const targetLength = Math.max(
            0,
            Math.trunc(requestedLength)
        );

        return Math.max(source.length, targetLength);
    }

    gw_guardStringMethod(
        "padEnd",
        gw_getPaddingLength
    );

    gw_guardStringMethod(
        "padStart",
        gw_getPaddingLength
    );


    // ========================================
    // API messaging
    // ========================================

    function send(type, data = {}) {
        if (!apiPost) return;

        try {
            apiPost({
                type,
                data
            });
        } catch (error) {
            // The supervisor may have closed the channel.
        }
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

    // ========================================
    // Error Handling
    // ========================================

    function gw_formatProjectError(error) {
        const message =
            error && typeof error.message === "string"
                ? error.message
                : String(error);

        const stack =
            error && typeof error.stack === "string"
                ? error.stack
                : "";

        // Find the student's main.js location.
        const matches = [
            ...stack.matchAll(/main\.js:(\d+):(\d+)/g)
        ];

        const match = matches[0];

        return {
            message,
            line: match ? Number(match[1]) : null,
            column: match ? Number(match[2]) : null
        };
    }

    function fail(error) {
        if (projectFailed) return;

        projectFailed = true;
        running = false;

        const formatted = gw_formatProjectError(error);

        send("GW_PROJECT_ERROR", {
            message: formatted.message,
            line: formatted.line,
            column: formatted.column
        });
    }

    // ========================================
    // Browser restrictions
    // ========================================

    function gw_disableBrowserAPIs() {
        const blockedAPIs = [
            // Browser storage
            "indexedDB",
            "caches",

            // Nested workers
            "Worker",
            "SharedWorker",

            // Network access
            "fetch",
            "WebSocket",
            "WebSocketStream",
            "XMLHttpRequest",
            "EventSource",
            "WebTransport"
        ];

        for (const api of blockedAPIs) {
            try {
                Object.defineProperty(self, api, {
                    value: undefined,
                    writable: false,
                    configurable: false
                });
            } catch (error) {
                throw new Error(
                    "Unable to disable browser API: " + api
                );
            }
        }
    }

    // ========================================
    // Assets
    // ========================================

    function dataURLToBlob(dataURL) {
        const parts = dataURL.split(",");

        if (parts.length !== 2) {
            throw new Error("Invalid asset data URL.");
        }

        const match = parts[0].match(
            /^data:([^;]+);base64$/
        );

        if (!match) {
            throw new Error("Unsupported asset encoding.");
        }

        const binary = atob(parts[1]);
        const bytes = new Uint8Array(binary.length);

        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }

        return new Blob([bytes], {
            type: match[1]
        });
    }

    async function loadAssets(assets, decodedImages = []) {
        // Release previously loaded bitmap resources.
        for (const bitmap of imageAssets.values()) {
            if (bitmap && typeof bitmap.close === "function") {
                bitmap.close();
            }
        }

        imageAssets.clear();
        soundAssets.clear();

        if (!assets || typeof assets !== "object") {
            return;
        }

        if (!Array.isArray(decodedImages)) {
            throw new Error("Invalid decoded image collection.");
        }

        // ----------------------------------------
        // Pre-decoded SVG images
        // ----------------------------------------

        const decodedImageMap = new Map();

        for (const item of decodedImages) {
            if (
                !item ||
                typeof item.name !== "string" ||
                !item.bitmap ||
                typeof item.bitmap.close !== "function"
            ) {
                throw new Error("Invalid pre-decoded SVG image.");
            }

            if (decodedImageMap.has(item.name)) {
                throw new Error(
                    "Duplicate decoded SVG image: " + item.name
                );
            }

            const bitmap = item.bitmap;

            if (
                !Number.isSafeInteger(bitmap.width) ||
                !Number.isSafeInteger(bitmap.height) ||
                bitmap.width <= 0 ||
                bitmap.height <= 0 ||
                bitmap.width > 4096 ||
                bitmap.height > 4096
            ) {
                throw new Error(
                    "Invalid decoded SVG dimensions: " + item.name
                );
            }

            const pixels = bitmap.width * bitmap.height;

            if (
                !Number.isSafeInteger(pixels) ||
                pixels > 16_777_216
            ) {
                throw new Error(
                    "Decoded SVG exceeds the image pixel limit: " +
                    item.name
                );
            }

            // Account for the bitmap in the existing image allocation budget.
            gw_reserveImagePixels(pixels);

            decodedImageMap.set(item.name, bitmap);
            imageAssets.set(item.name, bitmap);
        }

        // ----------------------------------------
        // Images
        // ----------------------------------------

        for (const asset of assets.images || []) {
            if (
                !asset ||
                typeof asset.name !== "string" ||
                typeof asset.url !== "string"
            ) {
                continue;
            }

            const isSvg = asset.name.toLowerCase().endsWith(".svg");

            if (isSvg) {
                // SVGs must have been decoded by the trusted runtime.
                if (!decodedImageMap.has(asset.name)) {
                    throw new Error(
                        "Missing pre-decoded SVG image: " + asset.name
                    );
                }

                // Already registered above. Do not decode the data URL.
                continue;
            }

            const blob = dataURLToBlob(asset.url);

            if (!(blob instanceof Blob)) {
                throw new Error(
                    "Invalid image asset: " + asset.name
                );
            }

            let bitmap;

            try {
                bitmap = await createImageBitmap(blob);

                if (
                    !bitmap ||
                    !Number.isSafeInteger(bitmap.width) ||
                    !Number.isSafeInteger(bitmap.height) ||
                    bitmap.width <= 0 ||
                    bitmap.height <= 0
                ) {
                    throw new Error(
                        "Invalid decoded image dimensions."
                    );
                }

                imageAssets.set(asset.name, bitmap);

            } catch (error) {
                if (bitmap && typeof bitmap.close === "function") {
                    bitmap.close();
                }

                throw new Error(
                    "Failed to load image asset '" +
                    asset.name +
                    "': " +
                    error.message
                );
            }
        }

        // ----------------------------------------
        // Sounds
        // ----------------------------------------

        for (const asset of assets.sounds || []) {
            if (
                !asset ||
                typeof asset.name !== "string" ||
                typeof asset.url !== "string"
            ) {
                continue;
            }

            soundAssets.set(asset.name, asset.url);
        }
    }



    function findAsset(map, name) {
        if (map.has(name)) return name;

        const normalized = String(name).replace(/^\/+/, "");

        return map.has(normalized) ? normalized : null;
    }

    // ========================================
    // Drawing
    // ========================================

    function initializeDrawing() {
        ctx = canvas.getContext("2d");

        if (!ctx) {
            throw new Error(
                "Unable to initialize the canvas."
            );
        }

        draw = ctx;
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
    }

    // ========================================
    // Image Allocation Guard
    // ========================================

    const GW_IMAGE_PIXEL_LIMIT = 16_777_216;

    let gw_imagePixelsUsed = 0;

    function gw_getImageDimensions(source) {
        if (!source || typeof source !== "object") {
            return null;
        }

        const width =
            source.width ??
            source.videoWidth ??
            source.naturalWidth;

        const height =
            source.height ??
            source.videoHeight ??
            source.naturalHeight;

        if (
            !Number.isSafeInteger(width) ||
            !Number.isSafeInteger(height) ||
            width < 0 ||
            height < 0
        ) {
            return null;
        }

        return {
            width,
            height,
            pixels: width * height
        };
    }

    function gw_reserveImagePixels(pixels) {
        if (
            !Number.isSafeInteger(pixels) ||
            pixels < 0 ||
            gw_imagePixelsUsed + pixels > GW_IMAGE_PIXEL_LIMIT
        ) {
            throw new RangeError(
                "Project exceeded the maximum image allocation budget."
            );
        }

        gw_imagePixelsUsed += pixels;
    }

    function gw_releaseImagePixels(pixels) {
        gw_imagePixelsUsed = Math.max(
            0,
            gw_imagePixelsUsed - pixels
        );
    }

    function gw_installImageAllocationGuard() {
        const nativeCreateImageBitmap = self.createImageBitmap;

        if (typeof nativeCreateImageBitmap !== "function") {
            return;
        }

        const guardedCreateImageBitmap = async function (
            source,
            ...args
        ) {
            const dimensions = gw_getImageDimensions(source);

            let reservedPixels = 0;

            if (dimensions) {
                reservedPixels = dimensions.pixels;

                // Handle the crop overload:
                // createImageBitmap(source, sx, sy, sw, sh, options)
                if (
                    args.length >= 4 &&
                    Number.isFinite(args[2]) &&
                    Number.isFinite(args[3])
                ) {
                    const cropWidth = Math.max(0, args[2]);
                    const cropHeight = Math.max(0, args[3]);

                    reservedPixels = Math.ceil(
                        cropWidth * cropHeight
                    );
                }

                gw_reserveImagePixels(reservedPixels);
            }

            let bitmap;

            try {
                bitmap = await Reflect.apply(
                    nativeCreateImageBitmap,
                    self,
                    [source, ...args]
                );
            } catch (error) {
                if (reservedPixels > 0) {
                    gw_releaseImagePixels(reservedPixels);
                }

                throw error;
            }

            // For sources whose dimensions were unavailable before
            // decoding, check the actual decoded bitmap afterward.
            if (reservedPixels === 0) {
                const actualPixels =
                    bitmap.width * bitmap.height;

                try {
                    gw_reserveImagePixels(actualPixels);
                    reservedPixels = actualPixels;
                } catch (error) {
                    bitmap.close();
                    throw error;
                }
            }

            return bitmap;
        };

        Object.defineProperty(self, "createImageBitmap", {
            value: guardedCreateImageBitmap,
            writable: false,
            configurable: false,
            enumerable: true
        });
    }

    gw_installImageAllocationGuard();

    // ========================================
    // OffscreenCanvas Allocation Guard
    // ========================================

    const GW_CANVAS_MAX_WIDTH = 4096;
    const GW_CANVAS_MAX_HEIGHT = 4096;
    const GW_CANVAS_PIXEL_LIMIT = 16_777_216;

    let gw_canvasPixelsUsed = 0;

    const gw_canvasReservations = new WeakMap();

    function gw_validateCanvasDimensions(width, height) {
        if (
            !Number.isSafeInteger(width) ||
            !Number.isSafeInteger(height) ||
            width < 0 ||
            height < 0 ||
            width > GW_CANVAS_MAX_WIDTH ||
            height > GW_CANVAS_MAX_HEIGHT
        ) {
            throw new RangeError(
                "Canvas dimensions exceed the permitted limits."
            );
        }

        const pixels = width * height;

        if (!Number.isSafeInteger(pixels)) {
            throw new RangeError(
                "Invalid canvas allocation size."
            );
        }

        return pixels;
    }

    function gw_reserveCanvasPixels(canvas, width, height) {
        const newPixels = gw_validateCanvasDimensions(
            width,
            height
        );

        const oldPixels =
            gw_canvasReservations.get(canvas) || 0;

        const additionalPixels = newPixels - oldPixels;

        if (
            gw_canvasPixelsUsed + additionalPixels >
            GW_CANVAS_PIXEL_LIMIT
        ) {
            throw new RangeError(
                "Project exceeded the maximum canvas allocation budget."
            );
        }

        gw_canvasPixelsUsed += additionalPixels;

        gw_canvasReservations.set(canvas, newPixels);
    }

    function gw_installOffscreenCanvasGuard() {
        const NativeOffscreenCanvas = self.OffscreenCanvas;

        if (typeof NativeOffscreenCanvas !== "function") {
            return;
        }

        const prototype = NativeOffscreenCanvas.prototype;

        const widthDescriptor =
            Object.getOwnPropertyDescriptor(prototype, "width");

        const heightDescriptor =
            Object.getOwnPropertyDescriptor(prototype, "height");

        if (
            !widthDescriptor ||
            !heightDescriptor ||
            typeof widthDescriptor.get !== "function" ||
            typeof widthDescriptor.set !== "function" ||
            typeof heightDescriptor.get !== "function" ||
            typeof heightDescriptor.set !== "function"
        ) {
            throw new Error(
                "Unable to install canvas allocation protection."
            );
        }

        // Protect canvas resizing.
        function gw_setCanvasDimension(canvas, dimension, value) {
            const width = dimension === "width"
                ? Number(value)
                : widthDescriptor.get.call(canvas);

            const height = dimension === "height"
                ? Number(value)
                : heightDescriptor.get.call(canvas);

            const newPixels = gw_validateCanvasDimensions(
                width,
                height
            );

            const oldPixels =
                gw_canvasReservations.get(canvas) || 0;

            const additionalPixels = newPixels - oldPixels;

            if (
                gw_canvasPixelsUsed + additionalPixels >
                GW_CANVAS_PIXEL_LIMIT
            ) {
                throw new RangeError(
                    "Project exceeded the maximum canvas allocation budget."
                );
            }

            // Perform the native resize before committing the reservation.
            if (dimension === "width") {
                widthDescriptor.set.call(canvas, value);
            } else {
                heightDescriptor.set.call(canvas, value);
            }

            gw_canvasPixelsUsed += additionalPixels;

            gw_canvasReservations.set(canvas, newPixels);
        }

        Object.defineProperty(prototype, "width", {
            configurable: false,
            enumerable: widthDescriptor.enumerable,

            get: widthDescriptor.get,

            set(value) {
                gw_setCanvasDimension(this, "width", value);
            }
        });

        Object.defineProperty(prototype, "height", {
            configurable: false,
            enumerable: heightDescriptor.enumerable,

            get: heightDescriptor.get,

            set(value) {
                gw_setCanvasDimension(this, "height", value);
            }
        });

        // Protect canvas construction.
        const GuardedOffscreenCanvas = new Proxy(
            NativeOffscreenCanvas,
            {
                construct(target, args, newTarget) {
                    const width = Number(args[0]);
                    const height = Number(args[1]);

                    const pixels = gw_validateCanvasDimensions(
                        width,
                        height
                    );

                    if (
                        gw_canvasPixelsUsed + pixels >
                        GW_CANVAS_PIXEL_LIMIT
                    ) {
                        throw new RangeError(
                            "Project exceeded the maximum canvas allocation budget."
                        );
                    }

                    const canvas = Reflect.construct(
                        target,
                        args,
                        newTarget
                    );

                    gw_canvasPixelsUsed += pixels;

                    gw_canvasReservations.set(
                        canvas,
                        pixels
                    );

                    return canvas;
                }
            }
        );

        Object.defineProperty(self, "OffscreenCanvas", {
            value: GuardedOffscreenCanvas,
            writable: false,
            configurable: false,
            enumerable: true
        });
    }

    gw_installOffscreenCanvasGuard();


    // ========================================
    // Gear Works API
    // ========================================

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

    function initializeGearWorks() {
        gearWorks = {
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

    // ========================================
    // Input
    // ========================================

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
    // Execution
    // ========================================

    function runFrame() {
        if (!running || projectFailed) return;

        try {
            self.forever();
        } catch (error) {
            fail(error);
            return;
        }

        if (running && !projectFailed) {
            send("GW_FRAME_DONE");
        }
    }

    async function startProject(data) {
        if (running) return;

        if (
            !data ||
            typeof data.source !== "string" ||
            !data.canvas
        ) {
            throw new Error("Invalid project initialization.");
        }

        canvas = data.canvas;

        initializeDrawing();
        initializeGearWorks();

        await loadAssets(
            data.assets || {},
            data.decodedImages || []
        );
        
        gw_allocationUsed = 0;

        const blob = new Blob(
            [
                data.source,
                "\n//# sourceURL=main.js"
            ],
            {
                type: "text/javascript"
            }
        );

        const url = URL.createObjectURL(blob);

        try {
            // Capture the trusted native import function.
            const trustedImportScripts = self.importScripts.bind(self);

            // Restrict importScripts completely (only allow files from the project itself in the future)
            Object.defineProperty(self, "importScripts", {
                value: function (...urls) {
                    throw new Error(
                        "External script imports are disabled in Gear Works projects."
                    );

                    return trustedImportScripts(...validatedUrls);
                },
                writable: false,
                configurable: false
            });

            // Load the project's main source.
            trustedImportScripts(url);
        } finally {
            URL.revokeObjectURL(url);
        }

        running = true;

        send("GW_PROJECT_STARTED");
    }

    // ========================================
    // Private control channel
    // ========================================

    function initializeChannels(api, control) {
        apiPort = api;
        controlPort = control;

        // Capture bound methods before project code runs.
        apiPost = apiPort.postMessage.bind(apiPort);
        controlPost = controlPort.postMessage.bind(controlPort);

        apiPort.addEventListener("message", function (event) {
            const message = event.data;

            if (!message || typeof message.type !== "string") {
                return;
            }

            if (message.type === "GW_INPUT") {
                if (running && !projectFailed) {
                    updateInput(message.data);
                }

                return;
            }

            if (message.type === "GW_FRAME") {
                runFrame();
            }
        });

        apiPort.start();

        controlPort.addEventListener("message", function (event) {
            const message = event.data;

            if (message && message.type === "GW_PING") {
                controlPost({
                    type: "GW_PONG"
                });
            }
        });

        controlPort.start();
    }

    // ========================================
    // Initialization
    // ========================================

    async function initialize(event) {
        const message = event.data;

        if (
            !message ||
            message.type !== "GW_EXECUTOR_INIT" ||
            event.ports.length !== 2
        ) {
            return;
        }

        self.removeEventListener("message", initialize);

        try {
            gw_disableBrowserAPIs();

            initializeChannels(
                event.ports[0],
                event.ports[1]
            );

            await startProject(message.data);
        } catch (error) {
            fail(error);
        }
    }

    self.addEventListener("message", initialize);

    self.addEventListener("error", function (event) {
        event.preventDefault();

        fail(
            event.error ||
            new Error(event.message || "Unknown error.")
        );
    });

    self.addEventListener("unhandledrejection", function (event) {
        event.preventDefault();

        fail(
            event.reason instanceof Error
                ? event.reason
                : new Error(String(event.reason))
        );
    });

})();
