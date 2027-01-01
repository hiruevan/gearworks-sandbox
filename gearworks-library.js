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
        // Classes
        // ========================================

        // ----------------------------------------
        // Sprites
        // ----------------------------------------

        class Sprite {
            /* Initialization functions/methods */

            static globalId = 0;

            // Constructor
            constructor(...args) {
                this.init();

                if (args.length === 1) {
                    const value = args[0];

                    if (value instanceof Point) {
                        this.goTo(value);
                    } else {
                        this.addImage(value);
                    }
                } else if (args.length === 2) {
                    const value = args;
                    if (value[0] instanceof Point) {
                        this.goTo(value[0]);
                        this.addImage(value[1]);
                    } else {
                        this.goTo(value[0], value[1]);
                    }
                } else if (args.length === 3) {
                    this.goTo(args[0], args[1]);
                    this.addImage(args[2]);
                } else {
                    this.error("Invalid constructor arguments.");
                }
            }

            // Initialize properties
            init() {
                // Properties
                this.id = Sprite.globalId++;

                this.position = new Point(0, 0);
                this.scale = new Vector2(1, 1);
                
                this.images = [];
                this.currentImage = 0;
                
                this.angle = 0;
                this.rotationStyle = "all-around";
                
                this.available = true;
            }

            /* Movement */

            // Go to a position
            goTo(x, y) {
                if (!this.available) this.error("Sprite is not available.");

                if (typeof x === "object" && x !== null) {
                    y = x.y;
                    x = x.x;
                }

                if (!Number.isFinite(x) || !Number.isFinite(y)) {
                    this.error("Invalid position.");
                }

                this.position.x = x;
                this.position.y = y;
            }

            // Move d steps in the direction the sprite is facing
            move(d) {
                if (!this.available) this.error("Sprite is not available.");

                this.position.x += Math.cos(this.angle) * d;
                this.position.y += Math.sin(this.angle) * d;
            }

            // Change position by dx and dy
            changePosition(dx, dy) {
                if (!this.available) this.error("Sprite is not available.");

                this.position.x += dx;
                this.position.y += dy;
            }

            // Rotate by a radians
            rotate(a) {
                if (!this.available) this.error("Sprite is not available.");

                this.angle = (this.angle + a) % (Math.PI * 2);
            }

            // Set angle to a radians
            setAngle(a) {
                if (!this.available) this.error("Sprite is not available.");

                this.angle = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
            }

            // Set rotation style
            setRotationStyle(style) {
                if (!this.available) this.error("Sprite is not available.");

                if (["all-around", "left-right", "no-rotate"].includes(style)) {
                    this.rotationStyle = style;
                } else {
                    this.error("Rotation style " + style + " is not a valid value.");
                }
            }

            // Point toward a position
            pointTo(x, y) {
                if (!this.available) this.error("Sprite is not available.");

                // Accept another Sprite as the target
                if (x instanceof Sprite) {
                    x = x.position;
                }

                // Accept Point or another {x, y} object
                if (typeof x === "object" && x !== null) {
                    y = x.y;
                    x = x.x;
                }

                if (!Number.isFinite(x) || !Number.isFinite(y)) {
                    this.error("Invalid target position.");
                }

                const dx = x - this.position.x;
                const dy = y - this.position.y;

                if (dx === 0 && dy === 0) return;

                this.setAngle(Math.atan2(dy, dx));
            }

            /* Images */

            // Add image(s) to the sprite
            addImage(image) {
                if (!this.available) this.error("Sprite is not available.");

                const images = Array.isArray(image) ? image : [image];

                for (const img of images) {
                    if (!img) this.error("Invalid image.");
                    this.images.push(img);
                }
            }

            // Set current image
            setCurrentImage(id) {
                if (!this.available) this.error("Sprite is not available.");

                if (!Number.isInteger(id) || id < 0 || id >= this.images.length) {
                    this.error("Invalid image index: " + id);
                }

                this.currentImage = id;
            }

            // Move to the next image
            nextImage() {
                if (!this.available) this.error("Sprite is not available.");

                if (this.images.length === 0) {
                    this.error("Sprite has no images.");
                }

                this.currentImage = (this.currentImage + 1) % this.images.length;
            }

            /* Collision */

            // Checks if touching another sprite
            touchingSprite(sprite) {
                if (!this.available) this.error("Sprite is not available.");
                if (!(sprite instanceof Sprite)) this.error("Argument must be a Sprite.");
                if (!sprite.available) this.error("Target sprite is not available.");

                const a = this.getCorners();
                const b = sprite.getCorners();

                if (!a || !b) return false;

                for (const polygon of [a, b]) {
                    for (let i = 0; i < 2; i++) {
                        const p1 = polygon[i];
                        const p2 = polygon[(i + 1) % 4];

                        const axis = new Vector2(
                            -(p2.y - p1.y),
                            p2.x - p1.x
                        );

                        const project = points => points.map(
                            p => p.x * axis.x + p.y * axis.y
                        );

                        const pa = project(a);
                        const pb = project(b);

                        if (
                            Math.max(...pa) < Math.min(...pb) ||
                            Math.max(...pb) < Math.min(...pa)
                        ) return false;
                    }
                }

                return true;
            }

            // Checks if the sprite's bounding box touches a rect
            touchingRect(rect) {
                if (!this.available) this.error("Sprite is not available.");

                if (
                    !rect ||
                    !Number.isFinite(rect.x) ||
                    !Number.isFinite(rect.y) ||
                    !Number.isFinite(rect.width) ||
                    !Number.isFinite(rect.height)
                ) {
                    this.error("Invalid rectangle.");
                }

                const a = this.getCorners();
                if (!a) return false;

                const left = Math.min(rect.x, rect.x + rect.width);
                const right = Math.max(rect.x, rect.x + rect.width);
                const top = Math.min(rect.y, rect.y + rect.height);
                const bottom = Math.max(rect.y, rect.y + rect.height);

                const b = [
                    new Point(left, top),
                    new Point(right, top),
                    new Point(right, bottom),
                    new Point(left, bottom)
                ];

                for (const polygon of [a, b]) {
                    for (let i = 0; i < 2; i++) {
                        const p1 = polygon[i];
                        const p2 = polygon[(i + 1) % 4];

                        const axis = new Vector2(
                            -(p2.y - p1.y),
                            p2.x - p1.x
                        );

                        const project = points => points.map(
                            p => p.x * axis.x + p.y * axis.y
                        );

                        const pa = project(a);
                        const pb = project(b);

                        if (
                            Math.max(...pa) < Math.min(...pb) ||
                            Math.max(...pb) < Math.min(...pa)
                        ) return false;
                    }
                }

                return true;
            }

            /* Other Methods */

            
            // Render the sprite
            draw() {
                if (!this.available) this.error("Sprite is not available.");

                const ctx = self.draw;

                if (!ctx) {
                    this.error("Drawing has not been initialized.");
                }

                const image = this.images[this.currentImage];

                if (!image) return;

                // Resolve image dimensions
                const name = findAsset(imageAssets, image);

                if (name === null) {
                    this.error("Image not found: " + image);
                }

                const asset = imageAssets.get(name);

                const width = asset.naturalWidth || asset.width;
                const height = asset.naturalHeight || asset.height;

                // Determine rendering orientation
                let drawAngle = this.angle;
                let flipX = 1;

                switch (this.rotationStyle) {
                    case "all-around":
                        // Rotate normally
                        break;

                    case "left-right":
                        // Flip horizontally when facing left
                        drawAngle = 0;
                        flipX = Math.cos(this.angle) < 0 ? -1 : 1;
                        break;

                    case "no-rotate":
                        // Always remain upright
                        drawAngle = 0;
                        break;

                    default:
                        this.error("Invalid rotation style: " + this.rotationStyle);
                }

                ctx.save();

                try {
                    ctx.translate(this.position.x, this.position.y);
                    ctx.rotate(drawAngle);
                    ctx.scale(this.scale.x * flipX, this.scale.y);

                    // Draw centered at the sprite's origin
                    ctx.image(
                        image,
                        -width / 2,
                        -height / 2
                    );

                } finally {
                    ctx.restore();
                }
            }

            // Get the four corners of the sprite's bounding box
            getCorners() {
                if (!this.available) this.error("Sprite is not available.");

                const image = this.images[this.currentImage];

                if (!image) return null;

                const name = findAsset(imageAssets, image);

                if (name === null) {
                    this.error("Image not found: " + image);
                }

                const asset = imageAssets.get(name);

                const width = (asset.naturalWidth || asset.width) *
                    Math.abs(this.scale.x);

                const height = (asset.naturalHeight || asset.height) *
                    Math.abs(this.scale.y);

                if (!Number.isFinite(width) || !Number.isFinite(height)) {
                    this.error("Invalid sprite dimensions.");
                }

                const hw = width / 2;
                const hh = height / 2;

                let collisionAngle = this.angle;

                if (
                    this.rotationStyle === "left-right" ||
                    this.rotationStyle === "no-rotate"
                ) {
                    collisionAngle = 0;
                }

                const cos = Math.cos(collisionAngle);
                const sin = Math.sin(collisionAngle);

                const corners = [
                    [-hw, -hh],
                    [hw, -hh],
                    [hw, hh],
                    [-hw, hh]
                ];

                return corners.map(([x, y]) => new Point(
                    this.position.x + x * cos - y * sin,
                    this.position.y + x * sin + y * cos
                ));
            }
        }


        // ----------------------------------------
        // Vectors
        // ----------------------------------------

        class Vector2 {
            constructor(x = 0, y = 0) {
                this.x = x;
                this.y = y;
            }

            // --- Basic Arithmetic (Mutates the vector and returns `this` for chaining) ---

            set(x, y) {
                this.x = x;
                this.y = y;
                return this;
            }

            add(v) {
                this.x += v.x;
                this.y += v.y;
                return this;
            }

            sub(v) {
                this.x -= v.x;
                this.y -= v.y;
                return this;
            }

            scale(scalar) {
                this.x *= scalar;
                this.y *= scalar;
                return this;
            }

            // --- Magnitude & Normalization ---

            length() {
                return Math.hypot(this.x, this.y);
            }

            lengthSq() {
                return this.x * this.x + this.y * this.y;
            }

            normalize() {
                const len = this.length();
                if (len > 0) {
                this.scale(1 / len);
                }
                return this;
            }

            limit(max) {
                const lenSq = this.lengthSq();
                if (lenSq > max * max) {
                this.normalize().scale(max);
                }
                return this;
            }

            // --- Products, Angles & Distance ---

            dot(v) {
                return this.x * v.x + this.y * v.y;
            }

            cross(v) {
                return this.x * v.y - this.y * v.x;
            }

            angle() {
                return Math.atan2(this.y, this.x);
            }

            rotate(radians) {
                const cos = Math.cos(radians);
                const sin = Math.sin(radians);
                const nx = this.x * cos - this.y * sin;
                const ny = this.x * sin + this.y * cos;
                this.x = nx;
                this.y = ny;
                return this;
            }

            distanceTo(v) {
                return Math.hypot(this.x - v.x, this.y - v.y);
            }

            lerp(v, alpha) {
                this.x += (v.x - this.x) * alpha;
                this.y += (v.y - this.y) * alpha;
                return this;
            }

            // --- Utilities ---

            clone() {
                return new Vector2(this.x, this.y);
            }

            equals(v) {
                return this.x === v.x && this.y === v.y;
            }

            toArray() {
                return [this.x, this.y];
            }

            toString() {
                return `Vector2(${this.x}, ${this.y})`;
            }

            // --- Static Methods (Returns a new Vector2 without mutating originals) ---

            static add(v1, v2) {
                return new Vector2(v1.x + v2.x, v1.y + v2.y);
            }

            static sub(v1, v2) {
                return new Vector2(v1.x - v2.x, v1.y - v2.y);
            }

            static fromAngle(radians, length = 1) {
                return new Vector2(Math.cos(radians) * length, Math.sin(radians) * length);
            }
        }

        class Vector3 {
            constructor(x = 0, y = 0, z = 0) {
                this.x = x;
                this.y = y;
                this.z = z;
            }

            // --- Basic Arithmetic (Mutates the vector and returns `this` for chaining) ---

            set(x, y, z) {
                this.x = x;
                this.y = y;
                this.z = z;
                return this;
            }

            add(v) {
                this.x += v.x;
                this.y += v.y;
                this.z += v.z;
                return this;
            }

            sub(v) {
                this.x -= v.x;
                this.y -= v.y;
                this.z -= v.z;
                return this;
            }

            scale(scalar) {
                this.x *= scalar;
                this.y *= scalar;
                this.z *= scalar;
                return this;
            }

            // --- Magnitude & Normalization ---

            length() {
                return Math.hypot(this.x, this.y, this.z);
            }

            lengthSq() {
                return this.x * this.x + this.y * this.y + this.z * this.z;
            }

            normalize() {
                const len = this.length();
                if (len > 0) {
                this.scale(1 / len);
                }
                return this;
            }

            limit(max) {
                const lenSq = this.lengthSq();
                if (lenSq > max * max) {
                this.normalize().scale(max);
                }
                return this;
            }

            // --- Products, Rotations & Distance ---

            dot(v) {
                return this.x * v.x + this.y * v.y + this.z * v.z;
            }

            // Mutates `this` into the cross product (this × v), returning a perpendicular vector
            cross(v) {
                const nx = this.y * v.z - this.z * v.y;
                const ny = this.z * v.x - this.x * v.z;
                const nz = this.x * v.y - this.y * v.x;
                this.x = nx;
                this.y = ny;
                this.z = nz;
                return this;
            }

            // Rotates around an arbitrary normalized `axis` vector by `radians` (Rodrigues' formula)
            rotateAxis(axis, radians) {
                const cos = Math.cos(radians);
                const sin = Math.sin(radians);
                const oneMinusCos = 1 - cos;

                const dot = this.dot(axis);
                const crossX = axis.y * this.z - axis.z * this.y;
                const crossY = axis.z * this.x - axis.x * this.z;
                const crossZ = axis.x * this.y - axis.y * this.x;

                this.x = this.x * cos + crossX * sin + axis.x * dot * oneMinusCos;
                this.y = this.y * cos + crossY * sin + axis.y * dot * oneMinusCos;
                this.z = this.z * cos + crossZ * sin + axis.z * dot * oneMinusCos;
                return this;
            }

            distanceTo(v) {
                return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z);
            }

            lerp(v, alpha) {
                this.x += (v.x - this.x) * alpha;
                this.y += (v.y - this.y) * alpha;
                this.z += (v.z - this.z) * alpha;
                return this;
            }

            // --- Utilities ---

            clone() {
                return new Vector3(this.x, this.y, this.z);
            }

            equals(v) {
                return this.x === v.x && this.y === v.y && this.z === v.z;
            }

            toArray() {
                return [this.x, this.y, this.z];
            }

            toString() {
                return `Vector3(${this.x}, ${this.y}, ${this.z})`;
            }

            // --- Static Methods (Returns a new Vector3 without mutating originals) ---

            static add(v1, v2) {
                return new Vector3(v1.x + v2.x, v1.y + v2.y, v1.z + v2.z);
            }

            static sub(v1, v2) {
                return new Vector3(v1.x - v2.x, v1.y - v2.y, v1.z - v2.z);
            }

            static cross(v1, v2) {
                return new Vector3(
                v1.y * v2.z - v1.z * v2.y,
                v1.z * v2.x - v1.x * v2.z,
                v1.x * v2.y - v1.y * v2.x
                );
            }
        }


        // ----------------------------------------
        // Drawing
        // ----------------------------------------

        class Point {
            constructor(x = 0, y = 0) {
                this.x = x;
                this.y = y;
            }

            // --- Position & Translation (Mutates the point and returns `this` for chaining) ---

            set(x, y) {
                this.x = x;
                this.y = y;
                return this;
            }

            // Moves this point by a Vector2 or (dx, dy) offset
            translate(dx, dy = 0) {
                if (typeof dx === 'object' && dx !== null) {
                this.x += dx.x;
                this.y += dx.y;
                } else {
                this.x += dx;
                this.y += dy;
                }
                return this;
            }

            // Rotates this point around a pivot point (defaults to origin 0, 0)
            rotateAround(radians, pivot = { x: 0, y: 0 }) {
                const cos = Math.cos(radians);
                const sin = Math.sin(radians);
                const dx = this.x - pivot.x;
                const dy = this.y - pivot.y;

                this.x = pivot.x + (dx * cos - dy * sin);
                this.y = pivot.y + (dx * sin + dy * cos);
                return this;
            }

            // Moves toward another point by `alpha` (0 to 1)
            lerp(p, alpha) {
                this.x += (p.x - this.x) * alpha;
                this.y += (p.y - this.y) * alpha;
                return this;
            }

            // --- Measurement & Vector Conversion ---

            distanceTo(p) {
                return Math.hypot(p.x - this.x, p.y - this.y);
            }

            distanceToSq(p) {
                const dx = p.x - this.x;
                const dy = p.y - this.y;
                return dx * dx + dy * dy;
            }

            // Returns the angle in radians from this point toward another point
            angleTo(p) {
                return Math.atan2(p.y - this.y, p.x - this.x);
            }

            // Returns a Vector2 pointing from this point to `target` (requires Vector2 class)
            vectorTo(target) {
                return new Vector2(target.x - this.x, target.y - this.y);
            }

            // Converts this point's coordinates into a Vector2
            toVector2() {
                return new Vector2(this.x, this.y);
            }

            // --- Utilities ---

            clone() {
                return new Point(this.x, this.y);
            }

            equals(p) {
                return this.x === p.x && this.y === p.y;
            }

            toArray() {
                return [this.x, this.y];
            }

            toString() {
                return `Point(${this.x}, ${this.y})`;
            }

            // --- Static Helpers ---

            static midpoint(p1, p2) {
                return new Point((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
            }

            static distance(p1, p2) {
                return Math.hypot(p2.x - p1.x, p2.y - p1.y);
            }
        }

        class Rect {
            constructor(x = 0, y = 0, width = 0, height = 0) {
                this.x = x;
                this.y = y;
                this.width = width;
                this.height = height;
            }

            // --- Edge & Center Getters ---

            get left() {
                return this.x;
            }

            get right() {
                return this.x + this.width;
            }

            get top() {
                return this.y;
            }

            get bottom() {
                return this.y + this.height;
            }

            get centerX() {
                return this.x + this.width / 2;
            }

            get centerY() {
                return this.y + this.height / 2;
            }

            get center() {
                return new Point(this.centerX, this.centerY);
            }

            // --- Position & Size Mutation (Returns `this` for chaining) ---

            set(x, y, width, height) {
                this.x = x;
                this.y = y;
                this.width = width;
                this.height = height;
                return this;
            }

            setCenter(x, y) {
                if (typeof x === 'object' && x !== null) {
                this.x = x.x - this.width / 2;
                this.y = x.y - this.height / 2;
                } else {
                this.x = x - this.width / 2;
                this.y = y - this.height / 2;
                }
                return this;
            }

            translate(dx, dy = 0) {
                if (typeof dx === 'object' && dx !== null) {
                this.x += dx.x;
                this.y += dx.y;
                } else {
                this.x += dx;
                this.y += dy;
                }
                return this;
            }

            // Expands or shrinks the rectangle equally on all sides while keeping its center
            inflate(dx, dy = dx) {
                this.x -= dx;
                this.y -= dy;
                this.width += dx * 2;
                this.height += dy * 2;
                return this;
            }

            // --- Collision & Containment ---

            // Checks if a Point or { x, y } object is inside the rectangle
            containsPoint(p) {
                return (
                p.x >= this.left &&
                p.x <= this.right &&
                p.y >= this.top &&
                p.y <= this.bottom
                );
            }

            // Checks if another Rect is completely inside this rectangle
            containsRect(other) {
                return (
                other.left >= this.left &&
                other.right <= this.right &&
                other.top >= this.top &&
                other.bottom <= this.bottom
                );
            }

            // Standard AABB (Axis-Aligned Bounding Box) overlap check
            intersects(other) {
                return (
                this.left < other.right &&
                this.right > other.left &&
                this.top < other.bottom &&
                this.bottom > other.top
                );
            }

            // Returns a new Rect representing the overlapping area, or null if none
            intersection(other) {
                const x1 = Math.max(this.left, other.left);
                const y1 = Math.max(this.top, other.top);
                const x2 = Math.min(this.right, other.right);
                const y2 = Math.min(this.bottom, other.bottom);

                if (x2 <= x1 || y2 <= y1) {
                return null;
                }
                return new Rect(x1, y1, x2 - x1, y2 - y1);
            }

            // --- Utilities ---

            clone() {
                return new Rect(this.x, this.y, this.width, this.height);
            }

            equals(other) {
                return (
                this.x === other.x &&
                this.y === other.y &&
                this.width === other.width &&
                this.height === other.height
                );
            }

            toArray() {
                return [this.x, this.y, this.width, this.height];
            }

            toString() {
                return `Rect(${this.x}, ${this.y}, ${this.width}, ${this.height})`;
            }

            // --- Static Constructors ---

            static fromPoints(p1, p2) {
                const x = Math.min(p1.x, p2.x);
                const y = Math.min(p1.y, p2.y);
                return new Rect(x, y, Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
            }

            static fromCenter(center, width, height) {
                return new Rect(
                center.x - width / 2,
                center.y - height / 2,
                width,
                height
                );
            }
        }


        class Circle {
            constructor(x = 0, y = 0, radius = 0) {
                this.x = x;
                this.y = y;
                this.radius = radius;
            }

            // --- Computed Properties ---

            get center() {
                return new Point(this.x, this.y);
            }

            set center(p) {
                this.x = p.x;
                this.y = p.y;
            }

            get diameter() {
                return this.radius * 2;
            }

            set diameter(d) {
                this.radius = d / 2;
            }

            get area() {
                return Math.PI * this.radius * this.radius;
            }

            get circumference() {
                return 2 * Math.PI * this.radius;
            }

            // --- Position & Size Mutation (Returns `this` for chaining) ---

            set(x, y, radius = this.radius) {
                this.x = x;
                this.y = y;
                this.radius = radius;
                return this;
            }

            translate(dx, dy = 0) {
                if (typeof dx === 'object' && dx !== null) {
                this.x += dx.x;
                this.y += dx.y;
                } else {
                this.x += dx;
                this.y += dy;
                }
                return this;
            }

            scale(factor) {
                this.radius *= factor;
                return this;
            }

            // --- Collision & Containment ---

            // Checks if a Point or { x, y } object is inside or on the edge of the circle
            containsPoint(p) {
                const dx = p.x - this.x;
                const dy = p.y - this.y;
                return dx * dx + dy * dy <= this.radius * this.radius;
            }

            // Checks if this circle overlaps with another Circle
            intersectsCircle(other) {
                const dx = other.x - this.x;
                const dy = other.y - this.y;
                const radiiSum = this.radius + other.radius;
                return dx * dx + dy * dy <= radiiSum * radiiSum;
            }

            // Checks if this circle overlaps with an axis-aligned Rect
            intersectsRect(rect) {
                const closestX = Math.max(rect.left, Math.min(this.x, rect.right));
                const closestY = Math.max(rect.top, Math.min(this.y, rect.bottom));

                const dx = this.x - closestX;
                const dy = this.y - closestY;
                return dx * dx + dy * dy <= this.radius * this.radius;
            }

            // Returns the axis-aligned bounding Rect enclosing this circle
            getBounds() {
                return new Rect(
                this.x - this.radius,
                this.y - this.radius,
                this.radius * 2,
                this.radius * 2
                );
            }

            // --- Utilities ---

            clone() {
                return new Circle(this.x, this.y, this.radius);
            }

            equals(other) {
                return (
                this.x === other.x &&
                this.y === other.y &&
                this.radius === other.radius
                );
            }

            toArray() {
                return [this.x, this.y, this.radius];
            }

            toString() {
                return `Circle(${this.x}, ${this.y}, ${this.radius})`;
            }

            // --- Static Constructors ---

            static fromCenter(point, radius) {
                return new Circle(point.x, point.y, radius);
            }

            static fromDiameter(p1, p2) {
                const cx = (p1.x + p2.x) / 2;
                const cy = (p1.y + p2.y) / 2;
                const radius = Math.hypot(p2.x - p1.x, p2.y - p1.y) / 2;
                return new Circle(cx, cy, radius);
            }
        }

        // ========================================
        // Library globals
        // ========================================

        // Forever loop
        self.forever = function () {};

        // Inputs
        const mouse = {
            x: 0,
            y: 0,
            point: new Point(),
            isDown: false
        };

        const keyboard = [];

        // Objects
        self.draw = null;
        self.gearWorks = null;
        self.mouse = mouse;
        self.keyboard = keyboard;

        // Classes
        self.Sprite = Sprite;
        self.Vector2 = Vector2;
        self.Vector3 = Vector3;
        self.Point = Point;
        self.Rect = Rect;
        self.Circle = Circle;

        // ========================================
        // initialization
        // ========================================

        // ----------------------------------------
        // Drawing
        // ----------------------------------------

        function initializeDrawing() { // TODO --- Make it so that it will also accept my other classes (Point, Circle, Rect, etc)
            const ctx = canvas.getContext("2d");

            if (!ctx) {
                throw new Error("Unable to initialize the canvas.");
            }

            const draw = ctx;
            self.draw = draw;

            // Preserve the original drawImage method.
            const gw_image = ctx.drawImage.bind(ctx);
            draw.drawImage = undefined;

            draw.background = function(color) {
                const previousColor = this.fillStyle;

                this.fillStyle = color;
                this.fillRect(0, 0, canvas.width, canvas.height);

                this.fillStyle = previousColor;
            };

            draw.clear = function() {
                draw.clearRect(0, 0, canvas.width, canvas.height);
            }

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
                        throw new Error("Image not found: " + pUrl);
                    }

                    image = imageAssets.get(name);
                }

                if (!image) {
                    throw new Error("Image unavailable.");
                }

                if (h === null && w === null) {
                    gw_image(image, x, y);
                } else if (
                    c === null &&
                    d === null &&
                    e === null &&
                    f === null
                ) {
                    gw_image(image, x, y, h, w);
                } else {
                    gw_image(image, x, y, h, w, c, d, e, f);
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
                deltaTime: 1000 / 60,
                fps: 60,
                delta: 1,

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

                clearConsole() {
                    send("GW_CLEAR_CONSOLE");
                },

                end() {
                    send("GW_TERMINATE_PROJECT");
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
            return self.gearWorks;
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
                mouse.point = new Point(data.x, data.y);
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