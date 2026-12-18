import { cp, copyFile } from "node:fs/promises";
import { build } from "esbuild";

await cp("extension", "dist", { recursive: true });
await build({
  entryPoints: ["model.js"],
  bundle: true,
  minify: true,
  legalComments: "linked",
  outfile: "dist/model.js",
  target: "chrome116"
});
await copyFile("node_modules/nsfwjs/LICENSE", "dist/NSFWJS-LICENSE.txt");
for (const variant of ["", "-simd", "-threaded-simd"]) {
  const file = `tfjs-backend-wasm${variant}.wasm`;
  await copyFile("node_modules/@tensorflow/tfjs-backend-wasm/dist/" + file, "dist/" + file);
}
