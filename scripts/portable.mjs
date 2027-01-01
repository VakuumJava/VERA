// Collect the desktop build into one folder that runs without installation.
import { chmod, cp, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const release = resolve(
  process.env.CARGO_TARGET_DIR || "apps/desktop/target",
  "release",
);
const dest = resolve(process.argv[2] ?? "dist", "VERA-linux-x86_64");
const solverFiles = ["py", "h", "rs", "js", "lua"].map(
  (type) => `vera.${type}`,
);
const documents = [
  "LICENSE",
  "README.md",
  "README.ru.md",
  "IMPLEMENTATION_STATUS.md",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.md",
  "docs",
];

await mkdir(`${dest}/examples/solver`, { recursive: true });
await cp(`${release}/vera-desktop`, `${dest}/vera-desktop`);
await cp("apps/desktop/icons/128x128.png", `${dest}/vera.png`);
// Links inside the service are relative and have to stay so after a move.
await cp("apps/desktop/resources", `${dest}/resources`, {
  recursive: true,
  verbatimSymlinks: true,
});
for (const name of documents)
  await cp(name, `${dest}/${name}`, { recursive: true });
for (const name of solverFiles)
  await cp(
    `services/analysis/vera/kit/${name}`,
    `${dest}/examples/solver/${name}`,
  );
await writeFile(
  `${dest}/VERA`,
  '#!/bin/sh\nexec "$(dirname -- "$(readlink -f -- "$0")")/vera-desktop" "$@"\n',
);
await chmod(`${dest}/VERA`, 0o755);
console.log(dest);
