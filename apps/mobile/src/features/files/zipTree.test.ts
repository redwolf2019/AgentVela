import { expect, it } from "vite-plus/test";

import { buildZipTree, flattenZipTree, zipDownloadTimeLeft, type ZipEntry } from "./zipTree";

const timeLeft = (seconds: number) =>
  zipDownloadTimeLeft({ receivedBytes: 1, totalBytes: 2, elapsedMs: seconds * 1000 });

const file = (path: string): ZipEntry => ({
  path,
  name: path.split("/").at(-1) ?? path,
  isDirectory: false,
  sizeBytes: 0,
  mimeType: "application/octet-stream",
  bytes: new Uint8Array(),
});

it("uses singular units when one minute or one second is left", () => {
  expect(timeLeft(1)).toBe("About 1 second left");
  expect(timeLeft(60)).toBe("About 1 minute left");
  expect(timeLeft(61)).toBe("About 2 minutes left");
});

it("matches accented paths from unaccented queries", () => {
  const tree = buildZipTree([file("Résumé.pdf"), file("notes.txt")]);
  expect(flattenZipTree(tree, new Set(), "resume").map((row) => row.node.label)).toEqual([
    "Résumé.pdf",
  ]);
});
