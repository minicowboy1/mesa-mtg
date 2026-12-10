"use client";

import { Component, type ReactNode } from "react";
import * as THREE from "three";

// Compartido por la mesa y la cabaña: texturas remotas (por el proxy) y su respaldo si fallan.

const patchedLoaders = new WeakSet<THREE.TextureLoader>();

export function configureTexture(loader: THREE.TextureLoader) {
  loader.setCrossOrigin("anonymous");
  if (patchedLoaders.has(loader)) return;
  patchedLoaders.add(loader);
  const original = loader.load.bind(loader);
  loader.load = (url, onLoad, onProgress, onError) =>
    original(
      url,
      (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 2;
        onLoad?.(texture);
      },
      onProgress,
      onError,
    );
}

export class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() {
    return { bad: true };
  }
  render() {
    return this.state.bad ? this.props.fallback : this.props.children;
  }
}
