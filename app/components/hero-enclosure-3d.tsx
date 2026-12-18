"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const MODEL_PATH = "/models/sentrix-enclosure.glb";
const INITIAL_ROTATION_Y = -0.35;
const TARGET_MODEL_SIZE = 2.6;
const DRAG_SENSITIVITY = 0.009;

type ViewerStatus = "loading" | "ready" | "error";

interface HeroEnclosure3DProps {
  className?: string;
  hintLabel?: string;
  ariaLabel?: string;
}

function createGrainBumpTexture(): THREE.CanvasTexture | null {
  const size = 128;
  const grainCanvas = document.createElement("canvas");
  grainCanvas.width = size;
  grainCanvas.height = size;
  const ctx = grainCanvas.getContext("2d");
  if (!ctx) return null;

  const imageData = ctx.createImageData(size, size);
  const data = imageData.data;
  // Deterministic LCG micro-grain so the texture is crisp and consistent across renders.
  let seed = 0x51a7e3;
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const v = 96 + ((seed >>> 24) & 63);
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  ctx.putImageData(imageData, 0, 0);

  const texture = new THREE.CanvasTexture(grainCanvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 8);
  texture.needsUpdate = true;
  return texture;
}

function isEffectivelyVisible(object: THREE.Object3D, root: THREE.Object3D): boolean {
  let curr: THREE.Object3D | null = object;
  while (curr) {
    if (!curr.visible) return false;
    if (curr === root) break;
    curr = curr.parent;
  }
  return true;
}

function disposeMaterial(material: THREE.Material) {
  for (const value of Object.values(material)) {
    if (value && typeof value === "object" && "isTexture" in value && value.isTexture) {
      (value as THREE.Texture).dispose();
    }
  }
  material.dispose();
}

function disposeObject3D(root: THREE.Object3D) {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach(disposeMaterial);
      } else if (child.material) {
        disposeMaterial(child.material);
      }
    }
  });
}

export function HeroEnclosure3D({
  className = "",
  hintLabel = "Drag to rotate",
  ariaLabel = "Interactive 3D Sentrix enclosure — drag horizontally to rotate",
}: HeroEnclosure3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<ViewerStatus>("loading");
  const [dragging, setDragging] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer | null = null;
    let roomEnv: RoomEnvironment | null = null;
    let envTarget: THREE.WebGLRenderTarget | null = null;
    let loadedModel: THREE.Object3D | null = null;
    let grainTexture: THREE.CanvasTexture | null = null;
    let rafId = 0;

    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      queueMicrotask(() => {
        if (!disposed) setStatus("error");
      });
      return () => {
        disposed = true;
      };
    }

    const canvas = renderer.domElement;
    canvas.className = "block h-full w-full outline-none";
    canvas.setAttribute("aria-hidden", "true");
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.environmentIntensity = 0.34;
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    roomEnv = new RoomEnvironment();
    envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const keyLight = new THREE.DirectionalLight(0xfff7e8, 1.95);
    keyLight.position.set(3.8, 5.2, 3.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -2.2;
    keyLight.shadow.camera.right = 2.2;
    keyLight.shadow.camera.top = 2.2;
    keyLight.shadow.camera.bottom = -2.2;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 16;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.014;
    keyLight.shadow.radius = 2.5;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.28);
    fillLight.position.set(-5, 1.5, 2.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xf59e0b, 0.9);
    rimLight.position.set(-2.5, 3, -5);
    scene.add(rimLight);

    grainTexture = createGrainBumpTexture();

    const pivotGroup = new THREE.Group();
    pivotGroup.rotation.y = INITIAL_ROTATION_Y;
    scene.add(pivotGroup);

    let framingBounds: { halfH: number; maxRadius: number } | null = null;
    let isVisible = true;
    let needsRender = false;
    let lastTime = 0;

    let isPointerDown = false;
    let isHorizontalDrag = false;
    let activePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let targetRotationY = INITIAL_ROTATION_Y;
    let currentRotationY = INITIAL_ROTATION_Y;

    const updateCameraFraming = () => {
      if (!renderer) return;
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width <= 0 || height <= 0) return;

      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      if (framingBounds) {
        const { halfH, maxRadius } = framingBounds;
        const vFov = THREE.MathUtils.degToRad(camera.fov);
        const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
        const distV = halfH / Math.tan(vFov / 2);
        const distH = maxRadius / Math.tan(hFov / 2);
        const distance = Math.max(distV, distH) * 1.08 + maxRadius * 0.22;
        camera.position.set(0, 0.12, distance);
        camera.lookAt(0, 0, 0);
      }

      needsRender = true;
      scheduleFrame();
    };

    const renderFrame = (now: number) => {
      rafId = 0;
      if (disposed || !renderer) return;

      const deltaSeconds = lastTime > 0 ? Math.min((now - lastTime) / 1000, 0.1) : 1 / 60;
      lastTime = now;

      const diff = targetRotationY - currentRotationY;
      const isDamping = Math.abs(diff) > 0.0005;

      if (isDamping) {
        currentRotationY += diff * Math.min(1, deltaSeconds * 12);
        pivotGroup.rotation.y = currentRotationY;
        needsRender = true;
      } else if (diff !== 0) {
        currentRotationY = targetRotationY;
        pivotGroup.rotation.y = currentRotationY;
        needsRender = true;
      }

      if (isVisible && needsRender && loadedModel) {
        renderer.render(scene, camera);
        needsRender = false;
      }

      if (isVisible && (isDamping || isHorizontalDrag)) {
        rafId = window.requestAnimationFrame(renderFrame);
      } else {
        lastTime = 0;
      }
    };

    const scheduleFrame = () => {
      if (disposed || !isVisible || rafId !== 0) return;
      rafId = window.requestAnimationFrame(renderFrame);
    };

    const resizeObserver = new ResizeObserver(() => {
      updateCameraFraming();
    });
    resizeObserver.observe(container);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        isVisible = entry.isIntersecting;
        if (isVisible) {
          needsRender = true;
          scheduleFrame();
        } else if (rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
          lastTime = 0;
        }
      },
      { threshold: 0.05 },
    );
    intersectionObserver.observe(container);

    const releaseDrag = (pointerId?: number) => {
      if (pointerId !== undefined && activePointerId === pointerId) {
        try {
          if (canvas.hasPointerCapture(pointerId)) {
            canvas.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore if capture was already released by the browser.
        }
      }
      isPointerDown = false;
      isHorizontalDrag = false;
      activePointerId = null;
      setDragging(false);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (activePointerId !== null) return;

      isPointerDown = true;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;

      if (e.pointerType === "mouse") {
        isHorizontalDrag = true;
        setDragging(true);
        setHasInteracted(true);
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors on detached elements.
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isPointerDown || e.pointerId !== activePointerId) return;

      if (!isHorizontalDrag) {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
          releaseDrag();
          return;
        }
        if (Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy)) {
          isHorizontalDrag = true;
          setDragging(true);
          setHasInteracted(true);
          lastX = e.clientX;
          try {
            canvas.setPointerCapture(e.pointerId);
          } catch {
            // Ignore pointer capture errors.
          }
        } else {
          return;
        }
      }

      const deltaX = e.clientX - lastX;
      lastX = e.clientX;
      if (deltaX !== 0) {
        targetRotationY += deltaX * DRAG_SENSITIVITY;
        needsRender = true;
        scheduleFrame();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerId !== activePointerId) return;
      releaseDrag(e.pointerId);
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);

    const loader = new GLTFLoader();
    loader.load(
      MODEL_PATH,
      (gltf) => {
        if (disposed) {
          disposeObject3D(gltf.scene);
          return;
        }

        const model = gltf.scene;
        loadedModel = model;

        model.traverse((obj) => {
          if (/^DS18B20_/i.test(obj.name)) {
            obj.visible = false;
          }

          if (obj instanceof THREE.Mesh) {
            obj.receiveShadow = true;
            obj.castShadow = !/Logo_Decal/i.test(obj.name);

            const hasUv = Boolean(obj.geometry.getAttribute("uv"));
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (!(mat instanceof THREE.MeshStandardMaterial)) continue;

              if (mat.name === "Mat_PIR_HDPE" && grainTexture && hasUv) {
                mat.bumpMap = grainTexture;
                mat.bumpScale = 0.01;
                mat.needsUpdate = true;
              } else if (mat.name === "Mat_Lid_Accent" && grainTexture && hasUv) {
                mat.bumpMap = grainTexture;
                mat.bumpScale = 0.0025;
                mat.needsUpdate = true;
              } else if (mat.name === "Mat_Broco_Plug" || mat.name === "Mat_Uticon_White") {
                mat.roughness = Math.max(mat.roughness, 0.28);
                mat.needsUpdate = true;
              } else if (mat.name === "Mat_Sentrix_Logo") {
                mat.depthWrite = false;
                mat.polygonOffset = true;
                mat.polygonOffsetFactor = -1;
                mat.needsUpdate = true;
              }
            }
          }
        });

        model.updateMatrixWorld(true);

        const visibleBox = new THREE.Box3();
        model.traverse((obj) => {
          if (obj instanceof THREE.Mesh && isEffectivelyVisible(obj, model)) {
            visibleBox.expandByObject(obj);
          }
        });

        if (visibleBox.isEmpty()) {
          visibleBox.setFromObject(model);
        }

        const visibleSize = visibleBox.getSize(new THREE.Vector3());
        const visibleCenter = visibleBox.getCenter(new THREE.Vector3());

        const shell = model.getObjectByName("Sentrix_Base_Shell");
        let pivotX = visibleCenter.x;
        let pivotZ = visibleCenter.z;
        if (shell) {
          const shellCenter = new THREE.Box3().setFromObject(shell).getCenter(new THREE.Vector3());
          pivotX = shellCenter.x;
          pivotZ = shellCenter.z;
        }
        const pivotY = visibleCenter.y;

        const scale = TARGET_MODEL_SIZE / Math.max(visibleSize.x, visibleSize.y, 1);
        model.scale.setScalar(scale);
        model.position.set(-pivotX * scale, -pivotY * scale, -pivotZ * scale);
        pivotGroup.add(model);

        let maxRadius = 0;
        for (const cx of [visibleBox.min.x, visibleBox.max.x]) {
          for (const cz of [visibleBox.min.z, visibleBox.max.z]) {
            const dx = (cx - pivotX) * scale;
            const dz = (cz - pivotZ) * scale;
            maxRadius = Math.max(maxRadius, Math.hypot(dx, dz));
          }
        }

        framingBounds = {
          halfH: (visibleSize.y * scale) / 2,
          maxRadius,
        };

        updateCameraFraming();
        setStatus("ready");
      },
      undefined,
      () => {
        if (!disposed) {
          setStatus("error");
        }
      },
    );

    return () => {
      disposed = true;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);

      if (loadedModel) {
        disposeObject3D(loadedModel);
      }
      grainTexture?.dispose();
      envTarget?.dispose();
      roomEnv?.dispose();
      renderer?.dispose();
      if (canvas.parentNode === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  if (status === "error") {
    return null;
  }

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={ariaLabel}
      style={{ touchAction: "pan-y" }}
      className={`relative h-full w-full select-none ${dragging ? "cursor-grabbing" : "cursor-grab"} ${className}`}
    >
      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-amber-500/25 border-t-amber-500" />
        </div>
      )}

      {status === "ready" && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 transition-opacity duration-300 ${
            hasInteracted ? "opacity-0" : "opacity-100"
          }`}
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)]/80 px-3 py-1 font-mono text-xs text-[var(--text-secondary)] shadow-sm backdrop-blur-sm">
            <svg
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5 text-amber-500"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12h14" />
              <path d="m9 8-4 4 4 4" />
              <path d="m15 8 4 4-4 4" />
            </svg>
            {hintLabel}
          </span>
        </div>
      )}
    </div>
  );
}
