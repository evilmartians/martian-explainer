import { test } from "node:test";
import assert from "node:assert/strict";
import { imageType } from "./image.ts";

test("an image is known by its extension, whatever the case", () => {
  assert.equal(imageType("img/Screen Shot 1.PNG"), "image/png");
  assert.equal(imageType("a.b/photo.jpeg"), "image/jpeg");
  assert.equal(imageType("icon.svg"), "image/svg+xml");
});

test("a name that only looks like a known type is not an image", () => {
  assert.equal(imageType("font.woff2"), null);
  assert.equal(imageType("png"), null);
  assert.equal(imageType("x.constructor"), null);
  assert.equal(imageType("x.__proto__"), null);
  assert.equal(imageType("x.toString"), null);
});
