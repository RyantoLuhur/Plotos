import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Keep the Vite-hosted copy of the 3D campus in sync with the canonical TES3D
 * project. The copy lives in frontend/public/campus (served at /campus/) so the
 * Three.js scene and its GLB assets work in dev and in the production build
 * without duplicating ~12 MB of art inside git.
 */
const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = resolve(frontendDir, "..", "TES3D");
const targetDir = resolve(frontendDir, "public", "campus");

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });

const audioFiles = readdirSync(sourceDir).filter((entry) =>
  /\.(mp3|ogg|wav)$/i.test(entry),
);

for (const entry of ["index.html", "src", "assets", ...audioFiles]) {
  cpSync(resolve(sourceDir, entry), resolve(targetDir, entry), { recursive: true });
}

console.log(`Synced ${sourceDir} -> ${targetDir}`);
