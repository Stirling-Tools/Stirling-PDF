import { describe, expect, it } from "vitest";
import { ThumbnailGenerationService } from "@editor/services/thumbnailGenerationService";

describe("ThumbnailGenerationService cache bound", () => {
  it("bounds retained bytes regardless of entry count", () => {
    const service = new ThumbnailGenerationService(10, 1000);
    for (let i = 0; i < 50; i++) {
      // 100 chars * 2 bytes = 200 bytes per thumbnail.
      service.addThumbnailToCache(`page#${i}`, `${i}`.padEnd(100, "x"));
    }

    const stats = service.getCacheStats();
    expect(stats.sizeBytes).toBeLessThanOrEqual(1000);
    expect(stats.size).toBe(5);
    expect(service.getThumbnailFromCache("page#0")).toBeNull();
    expect(service.getThumbnailFromCache("page#49")).not.toBeNull();
  });

  it("evicts deterministically when entries share a timestamp", () => {
    const now = Date.now;
    Date.now = () => 1234;
    try {
      const service = new ThumbnailGenerationService(10, 500);
      for (let i = 0; i < 10; i++) {
        service.addThumbnailToCache(`p${i}`, "x".repeat(100));
      }
      expect(service.getCacheStats().sizeBytes).toBeLessThanOrEqual(500);
      expect(service.getCacheStats().size).toBe(2);
    } finally {
      Date.now = now;
    }
  });

  it("releases old accounting when the same page is cached again", () => {
    const service = new ThumbnailGenerationService(10, 1000);
    service.addThumbnailToCache("page", "x".repeat(200));
    service.addThumbnailToCache("page", "y".repeat(100));

    expect(service.getCacheStats()).toMatchObject({
      size: 1,
      sizeBytes: 200,
    });
  });

  it("does not retain a thumbnail larger than the budget", () => {
    const service = new ThumbnailGenerationService(10, 500);
    service.addThumbnailToCache("small", "x".repeat(50));
    service.addThumbnailToCache("huge", "y".repeat(1000));

    expect(service.getThumbnailFromCache("huge")).toBeNull();
    expect(service.getCacheStats()).toMatchObject({
      size: 1,
      sizeBytes: 100,
    });
  });
});
