const esbuild = require("esbuild");

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

async function main() {
  const ctx = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile: "dist/extension.js",
    // vscode는 런타임 제공, ssh2/ftp는 네이티브 optional 바인딩이 있어 external로 두고
    // node_modules로 배포한다 (.vscodeignore에서 제외하지 않음)
    external: ["vscode", "ssh2-sftp-client", "ssh2", "basic-ftp", "cpu-features"],
    logLevel: "info",
  });

  if (watch) {
    await ctx.watch();
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
