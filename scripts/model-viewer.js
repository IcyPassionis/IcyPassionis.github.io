// 3D model viewer dialog for pages/model.html.
// Classic script (no build step): lazy-loads the vendored three.js modules with
// dynamic import() (resolved through the page's import map), renders the GLB
// into the dialog canvas, and provides pointer/pinch/wheel orbit controls.
// Render on demand only — no idle animation loop.
//
// Requires in HTML: #model-viewer-dialog (with .model-viewer-stage, poster,
// canvas, status, title, close button) and trigger buttons carrying
// data-model-viewer + data-model="<Name>" (GLB at repo-root models/<Name>.glb).

(function () {
    'use strict';

    // ---- Look tuning (Luna tunes these against the renders) ----
    var LOOK = {
        fov: 32,
        startAzimuthDeg: 35,
        startElevationDeg: 20,
        fitMargin: 1.16,
        minZoomFactor: 0.45,
        maxZoomFactor: 2.5,
        toneMapping: 'NeutralToneMapping',
        exposure: 1.0,
        envIntensity: 0.72,
        hemiSky: '#ffffff',
        hemiGround: '#8f7bb8',
        hemiIntensity: 0.55,
        keyColor: '#ffffff',
        keyIntensity: 1.6,
        keyDirection: [-0.45, 0.85, 0.55],
        fillColor: '#d6c7f9',
        fillIntensity: 0.35,
        fillDirection: [0.7, 0.2, -0.6],
        rotateSpeed: 0.006,
        zoomSpeed: 0.0012
    };
    // ---- End look tuning ----

    var dialogEl = document.getElementById('model-viewer-dialog');
    if (!dialogEl) {
        return;
    }

    var stageEl = document.getElementById('model-viewer-stage');
    var posterEl = document.getElementById('model-viewer-poster');
    var canvasEl = document.getElementById('model-viewer-canvas');
    var statusEl = document.getElementById('model-viewer-status');
    var titleEl = document.getElementById('model-viewer-title');
    var closeBtn = document.getElementById('model-viewer-close');

    var currentTrigger = null;
    var loadToken = 0;
    var rafId = null;
    var lib = null; // { THREE, GLTFLoader } once the dynamic imports settle
    var scene = null;
    var camera = null;
    var renderer = null;
    var lights = null; // { hemi, key, fill }
    var currentRoot = null;
    var modelCache = new Map();
    var currentModel = null;
    var activePointers = new Map();
    var lastPinchDistance = null;

    var orbit = {
        azimuth: 0,
        elevation: 0,
        zoom: 1,
        fitDistance: 0,
        radius: 0,
        halfExtents: null,
        target: null
    };

    function degToRad(deg) {
        return deg * Math.PI / 180;
    }

    function t(key, fallback) {
        return window.i18n && window.i18n.t ? (window.i18n.t(key) || fallback) : fallback;
    }

    // ----- Lazy library load (only on the first viewer open) -----

    var libPromise = null;

    function loadLibrary() {
        if (libPromise) {
            return libPromise;
        }
        // Literal specifiers: resolved against the document base URI and the
        // import map ("three" -> ../vendor/three/three.module.min.js).
        libPromise = Promise.all([
            import('../vendor/three/three.module.min.js'),
            import('../vendor/three/loaders/GLTFLoader.js'),
            import('../vendor/three/environments/RoomEnvironment.js')
        ]).then(function (modules) {
            return {
                THREE: modules[0],
                GLTFLoader: modules[1].GLTFLoader,
                RoomEnvironment: modules[2].RoomEnvironment
            };
        });
        // Clear the memo on failure so a later open can retry (the returned
        // promise still rejects, so callers see the error).
        libPromise.catch(function () {
            libPromise = null;
        });
        return libPromise;
    }

    // ----- Renderer / scene (created lazily on first successful library load) -----

    function ensureRenderer(loadedLib) {
        if (renderer) {
            return;
        }
        var THREE = loadedLib.THREE;

        renderer = new THREE.WebGLRenderer({
            canvas: canvasEl,
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance'
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE[LOOK.toneMapping] || THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = LOOK.exposure;
        // Transparent clear so the CSS violet stage shows through.
        renderer.setClearColor(0x000000, 0);

        scene = new THREE.Scene();
        // Soft studio environment for image-based lighting: needed because
        // several GLBs are metallic PBR (StreetLight is metalness 1.0) and
        // have no lights or textures of their own.
        var pmrem = new THREE.PMREMGenerator(renderer);
        scene.environment = pmrem.fromScene(new loadedLib.RoomEnvironment(), 0.04).texture;
        scene.environmentIntensity = LOOK.envIntensity;
        pmrem.dispose();

        camera = new THREE.PerspectiveCamera(LOOK.fov, 1, 0.01, 10000);
        orbit.target = new THREE.Vector3();

        lights = {
            hemi: new THREE.HemisphereLight(LOOK.hemiSky, LOOK.hemiGround, LOOK.hemiIntensity),
            key: new THREE.DirectionalLight(LOOK.keyColor, LOOK.keyIntensity),
            fill: new THREE.DirectionalLight(LOOK.fillColor, LOOK.fillIntensity)
        };
        scene.add(lights.hemi);
        scene.add(lights.key);
        scene.add(lights.fill);

        if (typeof ResizeObserver === 'function') {
            var observer = new ResizeObserver(function () {
                resizeRenderer();
                requestRender();
            });
            observer.observe(stageEl);
        }

        canvasEl.addEventListener('pointerdown', onPointerDown);
        canvasEl.addEventListener('pointermove', onPointerMove);
        canvasEl.addEventListener('pointerup', onPointerUp);
        canvasEl.addEventListener('pointercancel', onPointerUp);
        canvasEl.addEventListener('wheel', onWheel, { passive: false });
    }

    // ----- Resize -----

    // Distance at which the model's bounding box exactly fits the viewport for
    // the current orbit angles: project the 8 box corners into the camera basis
    // and push the camera back until every corner is inside the frustum.
    // Tighter than a bounding-sphere fit (tall or wide models fill the stage).
    function computeFitDistance(aspect) {
        if (!orbit.halfExtents) {
            return 0;
        }
        var vHalf = degToRad(LOOK.fov / 2);
        var hHalf = Math.atan(Math.tan(vHalf) * aspect);
        var tanV = Math.tan(vHalf);
        var tanH = Math.tan(hHalf);

        var sinAz = Math.sin(orbit.azimuth);
        var cosAz = Math.cos(orbit.azimuth);
        var sinEl = Math.sin(orbit.elevation);
        var cosEl = Math.cos(orbit.elevation);

        // Orbit basis around the target (camera sits along camDir).
        var camX = cosEl * sinAz, camY = sinEl, camZ = cosEl * cosAz;
        var rightX = cosAz, rightY = 0, rightZ = -sinAz;
        var upX = -sinEl * sinAz, upY = cosEl, upZ = -sinEl * cosAz;

        var ex = orbit.halfExtents.x;
        var ey = orbit.halfExtents.y;
        var ez = orbit.halfExtents.z;
        var dist = 0;
        for (var i = 0; i < 8; i++) {
            var px = (i & 1 ? ex : -ex);
            var py = (i & 2 ? ey : -ey);
            var pz = (i & 4 ? ez : -ez);
            var x = px * rightX + py * rightY + pz * rightZ;
            var y = px * upX + py * upY + pz * upZ;
            var z = px * camX + py * camY + pz * camZ; // toward the camera
            dist = Math.max(dist, z + Math.abs(x) / tanH, z + Math.abs(y) / tanV);
        }
        return Math.max(dist, 1e-4) * LOOK.fitMargin;
    }

    function resizeRenderer() {
        if (!renderer) {
            return;
        }
        var width = stageEl.clientWidth;
        var height = stageEl.clientHeight;
        if (width === 0 || height === 0) {
            return;
        }
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        if (orbit.halfExtents) {
            orbit.fitDistance = computeFitDistance(camera.aspect);
        }
    }

    // ----- Camera / orbit -----

    function updateCamera() {
        var minElevation = degToRad(-80);
        var maxElevation = degToRad(85);
        orbit.elevation = Math.max(minElevation, Math.min(maxElevation, orbit.elevation));
        orbit.zoom = Math.max(LOOK.minZoomFactor, Math.min(LOOK.maxZoomFactor, orbit.zoom));

        var distance = orbit.fitDistance * orbit.zoom;
        var cosEl = Math.cos(orbit.elevation);
        var sinEl = Math.sin(orbit.elevation);
        var sinAz = Math.sin(orbit.azimuth);
        var cosAz = Math.cos(orbit.azimuth);

        camera.position.set(
            orbit.target.x + distance * cosEl * sinAz,
            orbit.target.y + distance * sinEl,
            orbit.target.z + distance * cosEl * cosAz
        );
        camera.lookAt(orbit.target);
    }

    function resetOrbit() {
        orbit.azimuth = degToRad(LOOK.startAzimuthDeg);
        orbit.elevation = degToRad(LOOK.startElevationDeg);
        orbit.zoom = 1;
    }

    // ----- Render on demand (no idle loop) -----

    function requestRender() {
        if (rafId !== null) {
            return;
        }
        rafId = window.requestAnimationFrame(renderFrame);
    }

    function renderFrame() {
        rafId = null;
        if (!renderer || !scene || !camera || !dialogEl.open) {
            return;
        }
        renderer.render(scene, camera);
    }

    // ----- Loading -----

    function loadModel(name, loadedLib) {
        if (modelCache.has(name)) {
            return Promise.resolve(modelCache.get(name));
        }
        var url = new URL('../models/' + name + '.glb', document.baseURI).href;
        var loader = new loadedLib.GLTFLoader();
        return new Promise(function (resolve, reject) {
            loader.load(url, resolve, undefined, reject);
        }).then(function (gltf) {
            modelCache.set(name, gltf.scene);
            return gltf.scene;
        });
    }

    function attachModel(model, loadedLib) {
        var THREE = loadedLib.THREE;

        if (currentRoot) {
            scene.remove(currentRoot);
        }
        scene.add(model);
        currentRoot = model;
        currentModel = model;

        var box = new THREE.Box3().setFromObject(model);
        var center = box.getCenter(new THREE.Vector3());
        var size = box.getSize(new THREE.Vector3());
        var radius = Math.max(size.length() / 2, 1e-4);

        orbit.target.copy(center);
        orbit.radius = radius;
        orbit.halfExtents = {
            x: Math.max(size.x / 2, 1e-4),
            y: Math.max(size.y / 2, 1e-4),
            z: Math.max(size.z / 2, 1e-4)
        };

        // Keep the lights as scene children; aim them at the model's bounds.
        var keyDirection = new THREE.Vector3(LOOK.keyDirection[0], LOOK.keyDirection[1], LOOK.keyDirection[2]).normalize();
        var fillDirection = new THREE.Vector3(LOOK.fillDirection[0], LOOK.fillDirection[1], LOOK.fillDirection[2]).normalize();
        lights.key.position.copy(center).addScaledVector(keyDirection, radius * 4);
        lights.fill.position.copy(center).addScaledVector(fillDirection, radius * 4);
    }

    function showModel(name, token) {
        return loadLibrary().then(function (loadedLib) {
            if (token !== loadToken || !dialogEl.open) {
                return undefined;
            }
            ensureRenderer(loadedLib);
            resizeRenderer();
            return loadModel(name, loadedLib).then(function (model) {
                if (token !== loadToken || !dialogEl.open) {
                    return undefined;
                }
                attachModel(model, loadedLib);
                resetOrbit();
                orbit.fitDistance = computeFitDistance(camera.aspect);
                updateCamera();
                renderFrame();
                stageEl.classList.add('model-viewer-ready');
                requestRender();
                return undefined;
            });
        }).catch(function (err) {
            if (token !== loadToken) {
                return;
            }
            showError(err);
        });
    }

    // ----- Open / close -----

    function openViewer(trigger) {
        if (dialogEl.open) {
            return;
        }
        currentTrigger = trigger;
        var token = ++loadToken;

        var box = trigger.closest('.project-box');
        var titleNode = box ? box.querySelector('.project-title') : null;
        var cardImg = box ? box.querySelector('.project-thumbnail img') : null;

        var title = titleNode ? titleNode.textContent.trim() : (trigger.getAttribute('data-model') || '');
        titleEl.textContent = title;

        if (cardImg) {
            posterEl.src = cardImg.currentSrc || cardImg.src;
        }
        posterEl.alt = title;

        stageEl.classList.remove('model-viewer-ready', 'model-viewer-failed');
        statusEl.setAttribute('data-i18n', 'models.viewer.loading');
        statusEl.textContent = t('models.viewer.loading', 'Loading 3D model...');

        dialogEl.showModal();
        lockScroll();
        closeBtn.focus();

        showModel(trigger.getAttribute('data-model'), token);
    }

    function closeViewer() {
        if (!dialogEl.open) {
            return;
        }
        loadToken++;
        activePointers.clear();
        lastPinchDistance = null;
        if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
        }
        dialogEl.close();
        unlockScroll();
        if (currentTrigger && typeof currentTrigger.focus === 'function') {
            currentTrigger.focus();
        }
        currentTrigger = null;
    }

    function lockScroll() {
        var scrollbar = window.innerWidth - document.documentElement.clientWidth;
        document.documentElement.classList.add('model-viewer-locked');
        document.body.classList.add('model-viewer-locked');
        if (scrollbar > 0) {
            document.body.style.paddingRight = scrollbar + 'px';
        } else {
            document.body.style.paddingRight = '';
        }
    }

    function unlockScroll() {
        document.documentElement.classList.remove('model-viewer-locked');
        document.body.classList.remove('model-viewer-locked');
        document.body.style.paddingRight = '';
    }

    function showError(err) {
        stageEl.classList.remove('model-viewer-ready');
        stageEl.classList.add('model-viewer-failed');
        statusEl.setAttribute('data-i18n', 'models.viewer.error');
        statusEl.textContent = t('models.viewer.error', 'Could not load the 3D model. Try again over http(s).');
        console.warn('[model-viewer]', err);
    }

    // ----- Pointer / wheel controls (mouse + touch + pen unified) -----

    function onPointerDown(event) {
        if (!stageEl.classList.contains('model-viewer-ready')) {
            return;
        }
        canvasEl.setPointerCapture(event.pointerId);
        activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (activePointers.size === 2) {
            lastPinchDistance = pinchDistance();
        }
        event.preventDefault();
    }

    function pinchDistance() {
        var points = [];
        activePointers.forEach(function (point) {
            points.push(point);
        });
        if (points.length < 2) {
            return null;
        }
        var dx = points[0].x - points[1].x;
        var dy = points[0].y - points[1].y;
        return Math.sqrt(dx * dx + dy * dy);
    }

    function onPointerMove(event) {
        var stored = activePointers.get(event.pointerId);
        if (!stored) {
            return;
        }
        var dx = event.clientX - stored.x;
        var dy = event.clientY - stored.y;
        stored.x = event.clientX;
        stored.y = event.clientY;

        if (activePointers.size === 1) {
            orbit.azimuth -= dx * LOOK.rotateSpeed;
            orbit.elevation += dy * LOOK.rotateSpeed;
            updateCamera();
            requestRender();
        } else if (activePointers.size === 2) {
            var newDistance = pinchDistance();
            if (lastPinchDistance !== null && newDistance > 0) {
                orbit.zoom *= lastPinchDistance / newDistance;
                updateCamera();
                requestRender();
            }
            lastPinchDistance = newDistance;
        }
    }

    function onPointerUp(event) {
        activePointers.delete(event.pointerId);
        lastPinchDistance = null;
    }

    function onWheel(event) {
        if (!stageEl.classList.contains('model-viewer-ready')) {
            return;
        }
        event.preventDefault();
        orbit.zoom *= Math.exp(event.deltaY * LOOK.zoomSpeed);
        updateCamera();
        requestRender();
    }

    // ----- Wiring -----

    document.addEventListener('click', function (event) {
        var trigger = event.target.closest ? event.target.closest('[data-model-viewer]') : null;
        if (trigger) {
            openViewer(trigger);
        }
    });

    closeBtn.addEventListener('click', closeViewer);

    dialogEl.addEventListener('cancel', function (event) {
        event.preventDefault();
        closeViewer();
    });

    // Backdrop click closes (panel clicks bubble with an inner target).
    dialogEl.addEventListener('click', function (event) {
        if (event.target === dialogEl) {
            closeViewer();
        }
    });
})();
