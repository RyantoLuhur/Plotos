import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

// One shared Draco decoder, so every GLB in the world can be Draco-compressed
// without each module repeating the setup (and without loading it twice).
let sharedDraco = null;

export function createGLTFLoader() {
  if (!sharedDraco) {
    sharedDraco = new DRACOLoader();
    sharedDraco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
  }
  const loader = new GLTFLoader();
  loader.setDRACOLoader(sharedDraco);
  return loader;
}
