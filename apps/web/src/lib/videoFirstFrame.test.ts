import { describe, expect, it } from "vite-plus/test";

import { prepareVideoFirstFrame } from "./videoFirstFrame";

type PreviewVideo = Parameters<typeof prepareVideoFirstFrame>[0];

function previewVideo(overrides: Partial<PreviewVideo> = {}): PreviewVideo {
  return {
    autoplay: false,
    paused: true,
    seeking: false,
    readyState: 1,
    currentTime: 0,
    duration: 5,
    played: { length: 0, start: () => 0, end: () => 0 },
    src: "https://environment.test/api/assets/signed/video.mp4?signature=example",
    ...overrides,
  };
}

describe("prepareVideoFirstFrame", () => {
  it.each([
    ["video.mp4#t=0,4", null],
    ["video.mp4#xywh=0,0,100,100&%74=3", null],
    ["video%23t=3.mp4", 0],
  ] as const)(
    "distinguishes temporal fragments from encoded filename hashes: %s",
    (path, expectedWrite) => {
      let currentTime = 0;
      let written: number | null = null;
      const video = previewVideo({ src: `https://environment.test/${path}` });
      Object.defineProperty(video, "currentTime", {
        get: () => currentTime,
        set: (value: number) => {
          currentTime = value;
          written = value;
        },
      });

      prepareVideoFirstFrame(video);

      expect(written).toBe(expectedWrite);
    },
  );
});
